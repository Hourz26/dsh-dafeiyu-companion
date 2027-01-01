import { mkdir, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getCalendarInfo, isQuietHour, isNightSleepHour, sanitizePublicActivity, formatGroupEventTime, analyzeUserRhythm } from './life.mjs'
import { resolveSoulBehaviorKnobs } from './soul-habits-plus.mjs'
import { smartSegmentText, computeSegmentDelayMs } from './chat-pipeline.mjs'
import { rewriteIfYubagu, cleanChannelFormatLeaks, detectPeerFishyTone, analyzeRecentStyleDensity, detectYubagu } from './yubagu-guard.mjs'
import { createPurposeEngine } from './purpose-engine.mjs'
import { analyzeProactiveCadence, createSendCircuitBreaker } from './chat-polish.mjs'
import { createContactPauseGuard } from './life-rhythm.mjs'
import { didReplyShareTopic } from './companion-life-plus.mjs'
import { runNightBurst } from './tier2b-enhancements.mjs'
import { analyzeSlopForensics } from './slop-forensics.mjs'

export class ProactiveEngine {
  constructor({ store, life, memoryEngine = null, memoryAdapter = null, learningAdapter = null, tieba = null, bilibili = null, stickerEngine = null, memeEngine = null, gengWiki = null, lifeSemantic = null, exploration = null, bookshelf = null, growthTracker = null, peopleAligner = null, llmCall = null, onebot, sendToModel, sendGroupToModel = null, onGroupWarmSent = null, onPrivateProactiveSent = null, onSuppressLastPrivateTurn = null, getManualVoiceSince = null, maybeSendAutoVoice = null, maybeSendAutoSticker = null, onDreamMediaMaintain = null, canHandleScene = null, logger = console, now = () => Date.now() }) {
    this.store = store
    this.life = life
    this.memoryEngine = memoryEngine
    this.memoryAdapter = memoryAdapter
    this.learningAdapter = learningAdapter
    this.tieba = tieba
    this.bilibili = bilibili
    this.stickerEngine = stickerEngine
    this.memeEngine = memeEngine
    this.gengWiki = gengWiki
    this.lifeSemantic = lifeSemantic
    this.exploration = exploration
    this.bookshelf = bookshelf
    this.growthTracker = growthTracker
    this.peopleAligner = peopleAligner
    this.llmCall = llmCall
    this.onebot = onebot
    this.sendToModel = sendToModel
    this.sendGroupToModel = sendGroupToModel
    this.onGroupWarmSent = onGroupWarmSent
    this.onPrivateProactiveSent = onPrivateProactiveSent
    this.onSuppressLastPrivateTurn = onSuppressLastPrivateTurn
    this.getManualVoiceSince = getManualVoiceSince
    this.maybeSendAutoVoice = maybeSendAutoVoice
    this.maybeSendAutoSticker = maybeSendAutoSticker
    this.onDreamMediaMaintain = onDreamMediaMaintain
    this.logger = logger
    this.now = now
    this.canHandleScene = typeof canHandleScene === 'function' ? canHandleScene : () => true
    this.timer = null
    this.lastUserActiveAt = now()
    this._inboxReplying = false
    this._ticking = false
    this._growthThrottle = new Map()
    this.purpose = createPurposeEngine({ store, now })
    this.sendCircuit = createSendCircuitBreaker({ store, now })
    this.contactPause = createContactPauseGuard({ store, now })
  }

  _recordGrowth(branch, delta, reason, { minGapMs = 15 * 60000 } = {}) {
    if (!this.growthTracker?.recordEvent) return null
    try {
      const settings = this.store.getSettings()
      if (settings.life?.growth_tree_enabled === false) return null
      const nowMs = this.now()
      const last = this._growthThrottle.get(branch) || 0
      if (minGapMs > 0 && nowMs - last < minGapMs) return null
      this._growthThrottle.set(branch, nowMs)
      return this.growthTracker.recordEvent(branch, delta, reason)
    } catch {
      return null
    }
  }

  /** 轻量跨平台重名线索发现（只提议待审批候选，绝不自动认领） */
  _tryProposeIdentityByName({ platform = '', actorId = '', displayName = '', sourceLabel = '' } = {}) {
    if (!this.peopleAligner?.propose || !this.store?.db) return null
    try {
      const settings = this.store.getSettings()
      if (settings.chat?.people_align_enabled === false) return null
      const plat = String(platform || '').trim().toLowerCase()
      const extName = String(displayName || '').trim()
      const extId = String(actorId || extName || '').trim()
      if (!plat || !extId || extName.length < 3) return null
      if (/^(?:贴吧用户|吧友|匿名|用户|momo|bilibili|b站用户|未知|系统|大肥鱼|小鲸鱼)/i.test(extName)) return null
      const norm = extName.toLowerCase()

      let qqMatch = null
      try {
        const rows = this.store.db.prepare(
          'SELECT user_id, display_name FROM group_member_names WHERE lower(trim(display_name)) = ? ORDER BY updated_at DESC LIMIT 1'
        ).all(norm)
        if (rows?.length) {
          qqMatch = { id: String(rows[0].user_id), name: String(rows[0].display_name) }
        }
      } catch {}
      if (!qqMatch) {
        try {
          const rows = this.store.db.prepare(
            'SELECT target_qq, nickname FROM person_profiles WHERE lower(trim(nickname)) = ? LIMIT 1'
          ).all(norm)
          if (rows?.length) {
            qqMatch = { id: String(rows[0].target_qq), name: String(rows[0].nickname) }
          }
        } catch {}
      }
      if (!qqMatch?.id) return null
      return this.peopleAligner.propose({
        a: { platform: 'qq', id: qqMatch.id, name: qqMatch.name },
        b: { platform: plat, id: extId, name: extName },
        reason: `在${sourceLabel || plat}遇到与 QQ 昵称完全一致的用户「${extName}」`,
        score: 0.78,
      })
    } catch {
      return null
    }
  }

  /** 清醒闲暇后台自动生活节拍：自主书架翻书 + 目标驱动后台自主探索 */
  async runIdleLifeRoutines({ settings = null, ownerQq = '', now = this.now() } = {}) {
    const cfg = settings || this.store.getSettings()
    const cal = getCalendarInfo(now)
    const results = { book: null, exploration: null }

    // 1. 自主书架定时阅读（默认每 >=16 小时在 10:00~22:30 间自动读 1 节）
    if (this.bookshelf && cfg.life?.bookshelf_enabled !== false && cal.hour >= 10 && cal.hour <= 22) {
      try {
        const snap = this.bookshelf.snapshot(now)
        const activeBook = (snap.books || []).find(b => b.status === 'reading') || (snap.books || []).find(b => b.status === 'queued')
        const latestReadAt = (snap.books || []).reduce((mx, b) => Math.max(mx, Number(b.lastReadAt || 0)), 0)
        if (activeBook && (!latestReadAt || (now - latestReadAt) >= 16 * 3600000)) {
          const readRes = await this.bookshelf.readNextChapter({ llmCall: this.llmCall })
          if (readRes?.ok && readRes.book) {
            results.book = readRes
            this.store.recordIdleActivity({
              kind: 'bookshelf_read',
              summary: `闲暇翻了《${readRes.book.title}》第 ${readRes.book.currentChapter}/${readRes.book.totalChapters} 节：${String(readRes.note?.summary || '').slice(0, 80)}`,
              detail: {
                book_id: readRes.book.id,
                title: readRes.book.title,
                chapter: readRes.book.currentChapter,
                total_chapters: readRes.book.totalChapters,
                note: readRes.note?.summary || '',
              },
              shared_to_owner: false,
            })
            this._recordGrowth('world', 5, `阅读《${readRes.book.title}》第${readRes.book.currentChapter}节`, { minGapMs: 0 })
            try {
              this.purpose?.observe?.([{ owner: 'self', need: 'share', text: `读书《${readRes.book.title}》第${readRes.book.currentChapter}节` }])
            } catch {}
            console.log(`[大肥鱼陪伴] 自主书架已读完《${readRes.book.title}》第 ${readRes.book.currentChapter} 节`)
          }
        }
      } catch (err) {
        this.logger.warn?.('[大肥鱼陪伴] 自主书架后台阅读异常:', err?.message || err)
      }
    }

    // 2. 目标驱动后台自主探索（间隔随 soul_profile.curiosity_rate 动态调整，约 7~14 小时一次）
    if (this.exploration && cfg.proactive?.exploration_enabled !== false && cal.hour >= 9 && cal.hour <= 23) {
      try {
        const snap = this.exploration.snapshot()
        const soulKnobs = resolveSoulBehaviorKnobs(cfg)
        const intervalMs = Math.max(6 * 3600000, Math.round((16 - (soulKnobs.explorationChance ?? 0.325) * 14) * 3600000))
        const due = !snap.lastRunAt || (now - Number(snap.lastRunAt || 0)) >= intervalMs
        if (due) {
          if (snap.queued === 0) {
            let recentMemories = []
            try {
              const v5List = this.memoryAdapter?.engine?.listMemories?.({ personaId: 'default', layer: 'dynamic', limit: 12 })?.items || []
              recentMemories = v5List.length ? v5List : (ownerQq ? this.store.listMemories({ target_qq: ownerQq, limit: 10 }) : [])
            } catch {}
            const upcomingDates = typeof this.life?.getUpcomingDates === 'function'
              ? this.life.getUpcomingDates(7).map(d => ({ ...d, days_left: d.days_until }))
              : []
            this.exploration.seedFromContext({ memories: recentMemories, upcomingDates })

            // 若近期记忆里恰好没命中触发词，温和从在读书籍或今日节气补 1 个小兴趣点
            if (this.exploration.snapshot().queued === 0) {
              const curBook = this.bookshelf?.snapshot?.(now)?.books?.find(b => b.status === 'reading')
              const fallbackTopic = curBook?.title
                ? `${curBook.title} 背后的小故事`
                : (cal.is_solar_term_day && cal.solar_term ? `${cal.solar_term}节气有趣习俗` : '深海鲸鱼冷知识')
              this.exploration.addTopic(fallbackTopic, { source: 'idle_curiosity' })
            }
          }
          if (this.exploration.snapshot().queued > 0) {
            const expRes = await this.exploration.exploreNext({ llmCall: this.llmCall })
            if (expRes?.ok && expRes.topic) {
              results.exploration = expRes
              this.store.recordIdleActivity({
                kind: 'exploration',
                summary: `自主探索了「${expRes.topic.topic}」：${String(expRes.topic.findings || '').slice(0, 80)}`,
                detail: {
                  id: expRes.topic.id,
                  topic: expRes.topic.topic,
                  source: expRes.topic.source,
                  findings: expRes.topic.findings,
                  source_url: expRes.topic.sourceUrl || '',
                },
                shared_to_owner: false,
              })
              this._recordGrowth('world', 6, `自主探索「${expRes.topic.topic}」`, { minGapMs: 0 })
              try {
                this.purpose?.observe?.([{ owner: 'self', need: 'share', text: `探索「${expRes.topic.topic}」` }])
              } catch {}
              console.log(`[大肥鱼陪伴] 后台自主探索完成: ${expRes.topic.topic}`)
            }
          }
        }
      } catch (err) {
        this.logger.warn?.('[大肥鱼陪伴] 后台自主探索异常:', err?.message || err)
      }
    }

    return results
  }

  _getRhythm(targetQq, settings) {
    if (typeof this.life?.getOwnerRhythm === 'function') {
      return this.life.getOwnerRhythm(targetQq)
    }
    const timestamps = (targetQq && typeof this.store?.listUserTimelineTimestamps === 'function')
      ? this.store.listUserTimelineTimestamps(targetQq, { days: 14, limit: 800 })
      : []
    return analyzeUserRhythm(timestamps, { now: this.now(), settings })
  }

  _isInGoodnightWindow(cal, rhythm) {
    if (!rhythm?.goodnight_window) return false
    const extMin = cal.hour < 4 ? (cal.totalMinutes + 1440) : cal.totalMinutes
    return extMin >= rhythm.goodnight_window.start_min && extMin <= rhythm.goodnight_window.end_min
  }

  _logicalDateOf(now) {
    const cal = getCalendarInfo(now)
    return cal.hour < 4 ? getCalendarInfo(now - 4 * 3600000).date : cal.date
  }

  noteUserActivity() {
    this.lastUserActiveAt = this.now()
    try { this.purpose.feedback({ positive: true }) } catch {}
  }

  start() {
    if (this.timer) return
    this.timer = setInterval(() => {
      this.tick().catch(err => {
        console.error('[大肥鱼陪伴] 自主任务调度异常:', err?.message || err)
      })
    }, 5 * 60000)
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  _pickTargets(explicitQq) {
    if (explicitQq) return [String(explicitQq)]
    const cfg = this.store.getSettings().onebot || {}
    if (cfg.owner_qq) return [String(cfg.owner_qq)]
    return (cfg.allowed_private_qqs || []).map(String).filter(Boolean).slice(0, 1)
  }

  async tick() {
    if (this._ticking) return
    this._ticking = true
    try {
      return await this._tickImpl()
    } finally {
      this._ticking = false
    }
  }

  async _tickImpl() {
    const settings = this.store.getSettings()
    if (!settings.enabled) return
    const targets = this._pickTargets('')
    const ownerQq = targets[0] || ''

    // 1. 后台阶段性记忆总结（挂载 v5 动态记忆引擎后由 v5 统一负责总结/核心记忆/纪念日，不再重复跑旧引擎）
    if (ownerQq && this.memoryEngine && !this.memoryAdapter) {
      try {
        const res = await this.memoryEngine.consolidateTimeline(ownerQq, { force: false })
        if (res.ok) console.log(`[大肥鱼陪伴] ${res.summary}`)
      } catch {}
    }

    // 1.5 贴吧回复通知监测（始终拉取入库，但在睡觉或安静时段暂缓自动回复，醒来后再回）
    const now = this.now()
    const lifeState = this.life.tickLifeState()
    const canAct = !isQuietHour(now, settings) && lifeState.sleep_stage !== 'sleeping'

    const ownTieba = this.canHandleScene('tieba')
    const ownBili = this.canHandleScene('bilibili')
    const ownQqPriv = this.canHandleScene('qq_private')
    const ownQqGrp = this.canHandleScene('qq_group')

    if (ownTieba && this.tieba && settings.tieba?.enabled && settings.tieba?.permissions?.inbox_monitor) {
      try {
        const inbox = await this.tieba.checkInbox()
        if (inbox.ok) {
          this._recordPlatformAuthState('tieba', { expired: false })
          if (inbox.fresh_count > 0) {
            console.log(`[大肥鱼陪伴] 贴吧收到 ${inbox.fresh_count} 条新回复通知`)
          }
        } else if (isAuthExpiredReason(inbox.reason)) {
          this._recordPlatformAuthState('tieba', { expired: true, reason: inbox.reason })
        }
        if (canAct) {
          await this.replyUnhandledInboxOnce().catch(err => {
            console.warn('[大肥鱼陪伴] 贴吧收件箱自动跟进异常:', err?.message || err)
          })
        }
      } catch {}
    }

    // 1.55 贴吧每日自动签到（纯 HTTP 0 Token，每天北京时间 00:05 后自动执行 1 次）
    if (ownTieba && this.tieba && settings.tieba?.enabled && settings.tieba?.permissions?.sign === true && typeof this.tieba.signBars === 'function') {
      try {
        const calSign = getCalendarInfo(now)
        const lastSignDate = this.store.getKv?.('tieba_auto_sign_date', '') || ''
        if (lastSignDate !== calSign.date && calSign.totalMinutes >= 5) {
          const signRes = await this.tieba.signBars()
          if (signRes?.ok) {
            this._recordPlatformAuthState('tieba', { expired: false })
            this.store.setKv?.('tieba_auto_sign_date', calSign.date)
            const signedCnt = Array.isArray(signRes.results) ? signRes.results.filter(r => r.ok || r.already).length : (signRes.signed_count || 0)
            this.store.recordIdleActivity({
              kind: 'tieba_sign',
              summary: `贴吧每日自动签到完成（${calSign.date}，处理 ${signedCnt} 个吧）`,
              detail: { date: calSign.date, count: signedCnt },
              shared_to_owner: false,
            })
            console.log(`[大肥鱼陪伴] 贴吧每日自动签到完成 (${calSign.date}): 处理 ${signedCnt} 个吧`)
          } else if (isAuthExpiredReason(signRes?.reason)) {
            this._recordPlatformAuthState('tieba', { expired: true, reason: signRes.reason })
          }
        }
      } catch (err) {
        console.warn('[大肥鱼陪伴] 贴吧每日自动签到异常:', err?.message || err)
      }
    }

    // 1.55 轻量后台刷新天气缓存（每 >= 45 分钟 0-Token 拉一次，让天气剧变提醒与动态语境常鲜）
    if (this.life && typeof this.life.getWeather === 'function') {
      const lastWeatherAt = Number(this.life.weatherCache?.at || 0)
      if (!lastWeatherAt || (this.now() - lastWeatherAt) >= 45 * 60000) {
        this.life.getWeather().catch(() => {})
      }
    }

    // 1.6 B站收件箱（评论回复 / @通知 / 私信）轻量独立监测（平时纯接口 0 Token，有新消息才回复，不被单轨间隔阻塞）
    if (ownBili && this.bilibili && settings.bilibili?.enabled && (settings.bilibili?.permissions?.inbox_monitor || settings.bilibili?.permissions?.dm_monitor)) {
      try {
        if (settings.bilibili?.permissions?.inbox_monitor) {
          const bInbox = await this.bilibili.checkInbox()
          if (bInbox.ok) {
            this._recordPlatformAuthState('bilibili', { expired: false })
            if (bInbox.fresh_count > 0) {
              console.log(`[大肥鱼陪伴] B站收到 ${bInbox.fresh_count} 条新回复/@通知`)
            }
          } else if (isAuthExpiredReason(bInbox.reason)) {
            this._recordPlatformAuthState('bilibili', { expired: true, reason: bInbox.reason })
          }
        }
        if (settings.bilibili?.permissions?.dm_monitor) {
          const bDm = await this.bilibili.checkDmInbox()
          if (bDm.ok) {
            this._recordPlatformAuthState('bilibili', { expired: false })
            if (bDm.fresh_count > 0) {
              console.log(`[大肥鱼陪伴] B站收到 ${bDm.fresh_count} 条新私信`)
            }
          } else if (isAuthExpiredReason(bDm.reason)) {
            this._recordPlatformAuthState('bilibili', { expired: true, reason: bDm.reason })
          }
        }
        if (canAct && (settings.bilibili?.permissions?.reply || settings.bilibili?.permissions?.direct_message)) {
          await this.replyUnhandledBilibiliInboxOnce().catch(err => {
            console.warn('[大肥鱼陪伴] B站收件箱自动跟进异常:', err?.message || err)
          })
        }
      } catch {}
    }

    // 1.8 主人 QQ 空间动态自动点赞/短评关怀（每轮最多 1 条新说说，严格去重）
    if (ownQqPriv && ownerQq && this.onebot?.connected && settings.qq_social?.qzone_enabled !== false && (settings.qq_social?.qzone_auto_like_owner || settings.qq_social?.qzone_auto_comment_owner)) {
      try {
        const qRes = await this.onebot.getQzoneFeeds({ target_uin: ownerQq, count: 3 })
        const first = (qRes.feeds || [])[0]
        const tid = String(first?.tid || first?.cellid || first?.id || '')
        if (tid && !this.store.hasQzoneSeen(tid)) {
          let liked = 0
          let commented = 0
          if (settings.qq_social.qzone_auto_like_owner) {
            await this.onebot.likeQzone({ tid, target_uin: ownerQq, abstime: first?.abstime || first?.created_time || 0 }).then(() => { liked = 1 }).catch(() => {})
          }
          if (settings.qq_social.qzone_auto_comment_owner && typeof this.llmCall === 'function') {
            const txt = String(first?.content || first?.summary?.summary || first?.text || '').slice(0, 140)
            if (txt) {
              const cPrompt = `你是「${settings.role_name || '大肥鱼'}」。主人刚刚发了一条 QQ 空间说说：「${txt}」。请写一句 8~30 字的自然温暖/可爱评论（不用句号，不要多余解释）。`
              const comment = String(await this.llmCall(cPrompt) || '').trim().replace(/^["“]|["”]$/g, '')
              if (comment) {
                await this.onebot.commentQzone({ tid, target_uin: ownerQq, content: comment }).then(() => { commented = 1 }).catch(() => {})
              }
            }
          }
          if (liked || commented) {
            this.store.markQzoneSeen({ tid, target_uin: ownerQq, liked, commented })
            console.log(`[大肥鱼陪伴] 已互动主人 QQ 空间说说 tid=${tid} liked=${liked} commented=${commented}`)
          }
        }
      } catch {}
    }

    // 1.85 清醒闲暇轻量自生活节拍：自动翻书（书架）+ 后台自主探索（长间隔节流，不占私聊配额）
    if (canAct) {
      await this.runIdleLifeRoutines({ settings, ownerQq, now }).catch(() => {})
    }

    // 1.88 夜间睡眠期三阶段做梦整理（Light → REM → Deep，每晚 02:30~05:30 通过 NightBurst 串行跑 1 次）
    if (this.memoryAdapter?.runDreamCycle && settings.memory?.night_dreaming_enabled !== false) {
      const calNight = getCalendarInfo(now)
      const inDreamWindow = calNight.totalMinutes >= 150 && calNight.totalMinutes <= 330
      const lastDreamDate = this.store.getKv?.('night_dream_burst_date', '') || ''
      if (inDreamWindow && lastDreamDate !== calNight.date && (lifeState.sleep_stage === 'sleeping' || isQuietHour(now, settings))) {
        try {
          const roleName = settings.role_name || '大肥鱼'
          const burst = await runNightBurst([
            {
              name: 'dream_cycle',
              run: () => this.memoryAdapter.runDreamCycle({
                personaId: 'default',
                roleName,
                llmCall: typeof this.llmCall === 'function' ? this.llmCall : null,
                onLightMediaMaintain: typeof this.onDreamMediaMaintain === 'function' ? this.onDreamMediaMaintain : null,
                now,
              }),
            },
            {
              name: 'slop_forensics',
              run: () => {
                const samples = []
                try {
                  if (ownerQq && typeof this.store.recentTimeline === 'function') {
                    for (const row of this.store.recentTimeline(ownerQq, 40) || []) {
                      if (row?.role === 'assistant' && row.content) samples.push(row.content)
                    }
                  }
                  if (typeof this.store.listTiebaOutbox === 'function') {
                    for (const row of this.store.listTiebaOutbox(20) || []) {
                      if (row?.status === 'confirmed' && row.body) samples.push(row.body)
                    }
                  }
                } catch {}
                const report = analyzeSlopForensics(samples)
                try { this.store.setKv?.('slop_forensics_report', { ...report, date: calNight.date, at: now }) } catch {}
                return report
              },
            },
          ])
          const dreamRes = burst[0]?.ok ? burst[0].value : null
          if (burst[0]?.ok) {
            this.store.setKv?.('night_dream_burst_date', calNight.date)
          }
          if (dreamRes?.rem?.dreamText && typeof this.store.addDiary === 'function') {
            this.store.addDiary({
              kind: 'dream',
              title: `${calNight.date} 夜里的小梦`,
              content: dreamRes.rem.dreamText,
            })
          }
          if (dreamRes) {
            console.log(
              `[大肥鱼陪伴] 夜间做梦整合完成(${calNight.date}): scenes=${dreamRes.rem?.scenesCreated || 0} links=${dreamRes.rem?.retroactiveLinks || 0} promoted=${dreamRes.deep?.promotedIds?.length || 0}`
            )
          }
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] 夜间做梦整合异常:', err?.message || err)
        }
      }
    }

    // 2. 统一单轨自主意识唤醒（默认开启）：每隔 heartbeat_interval_minutes 唤醒一次，大肥鱼自己决定只做 1 件事（QQ私聊/暖群/贴吧/B站/休息）
    if (settings.proactive?.unified_heartbeat_enabled !== false) {
      await this.runUnifiedHeartbeat({ manual: false, ownerQq, lifeState, canAct }).catch(err => {
        console.warn('[大肥鱼陪伴] 单轨自主唤醒异常:', err?.message || err)
      })
      return
    }

    // ---- 以下为关闭单轨模式时的兼容多轨调度 ----
    // 2. 常规主动联系（含睡前晚安 / 纪念日 / 自适应早安 / 饭点 / 未完话头 / 空闲搭话）
    const pRes = ownQqPriv ? await this.evaluateOnce({ manual: false }) : { sent: false }
    if (pRes.sent && pRes.kind !== 'goodnight') return

    // 2.2 白名单活跃群睡前主动道晚安（不占私聊配额，严格隔离私聊隐私）
    if (ownQqGrp && !isQuietHour(now, settings) && this.onebot?.connected && settings.proactive?.enabled && settings.proactive?.group_goodnight_enabled !== false) {
      const cal = getCalendarInfo(now)
      const rhythm = this._getRhythm(ownerQq, settings)
      if (this._isInGoodnightWindow(cal, rhythm)) {
        await this.evaluateGroupGoodnightOnce({ manual: false, rhythm }).catch(err => {
          console.warn('[大肥鱼陪伴] 群聊睡前晚安调度异常:', err?.message || err)
        })
      }
    }

    if (pRes.sent) return

    // 2.5 白名单 QQ 群冷场主动暖群（读空气 + 无人回应熔断 + 严格隔离私聊隐私）
    if (ownQqGrp && canAct && this.onebot?.connected && settings.proactive?.enabled && settings.proactive?.group_warm_enabled !== false) {
      await this.evaluateGroupWarmOnce({ manual: false }).catch(err => {
        console.warn('[大肥鱼陪伴] 主动暖群调度异常:', err?.message || err)
      })
    }

    // 3. 贴吧双轨独立调度：
    if (ownTieba && this.tieba && settings.tieba?.enabled) {
      const hasInteractPerm = (settings.tieba?.permissions?.reply === true && (settings.tieba?.autonomous_reply_bars || []).length > 0)
        || (settings.tieba?.permissions?.post === true && (settings.tieba?.proactive_post_bars || []).length > 0)

      if (canAct && hasInteractPerm) {
        const interactMinutes = Math.max(5, Number(settings.tieba?.interact_interval_minutes ?? 30))
        const lastInteract = this.store.lastIdleActivityAt('tieba_interact')
        if ((now - lastInteract) >= interactMinutes * 60000) {
          await this.runTiebaInteract({ manual: false }).catch(err => {
            console.warn('[大肥鱼陪伴] 贴吧轻量互动轨异常:', err?.message || err)
          })
        }
      }

      if (settings.proactive?.enabled && settings.proactive?.idle_enabled && settings.proactive?.idle_tieba_enabled && canAct) {
        const idleMs = (settings.proactive?.idle_after_minutes ?? 30) * 60000
        const lastBrowse = this.store.lastIdleActivityAt('tieba_browse')
        const browseMinutes = Math.max(10, Number(settings.tieba?.browse_interval_minutes ?? 60))
        if ((now - this.lastUserActiveAt) >= idleMs && (now - lastBrowse) >= browseMinutes * 60000) {
          await this.runIdleTiebaBrowse({ manual: false, targetQq: ownerQq }).catch(err => {
            console.warn('[大肥鱼陪伴] 贴吧读帖学习轨异常:', err?.message || err)
          })
        }
      }
    }

    // 4. B站自动刷站（兼容多轨模式）
    if (ownBili && this.bilibili && settings.bilibili?.enabled && canAct) {
      const scrollMinutes = Math.max(15, Number(settings.bilibili?.scroll_interval_minutes ?? 90))
      const lastScroll = this.store.lastIdleActivityAt('bilibili_scroll')
      if ((now - lastScroll) >= scrollMinutes * 60000) {
        await this.runIdleBilibiliScroll({ manual: false }).catch(err => {
          console.warn('[大肥鱼陪伴] B站自动刷站异常:', err?.message || err)
        })
      }
    }
  }

  /**
   * 单轨自主意识唤醒（Unified Heartbeat）：
   * 每隔 heartbeat_interval_minutes 唤醒一次大肥鱼，由她结合时间/作息/额度/近期动态自己选 1 件事做，
   * 避免 QQ/贴吧/B站 多条轨道并行空转烧 Token，也更像只有一个脑子的真实陪伴体。
   */
  _recordPlatformAuthState(platform, { expired = false, reason = '' } = {}) {
    if (!this.store?.setKv) return
    const key = `platform_auth_issue:${platform}`
    if (!expired) {
      if (this.store.getKv?.(key, null)) {
        this.store.setKv(key, null)
        this.store.setKv(`platform_auth_notified:${platform}`, 0)
      }
      return
    }
    const prev = this.store.getKv?.(key, null)
    const now = this.now()
    this.store.setKv(key, {
      platform,
      expired: true,
      reason: String(reason || 'Cookie 已过期或未登录').slice(0, 120),
      detected_at: prev?.detected_at || now,
      updated_at: now,
    })
  }

  _getPendingAuthIssues(settings, now = this.now()) {
    const out = []
    const checks = [
      { id: 'tieba', name: '贴吧', enabled: settings.tieba?.enabled !== false, configured: this.tieba?.statusSnapshot?.()?.configured === true },
      { id: 'bilibili', name: 'B站', enabled: settings.bilibili?.enabled === true, configured: this.bilibili?.statusSnapshot?.()?.configured === true },
    ]
    for (const c of checks) {
      if (!c.enabled || !c.configured) continue
      const issue = this.store.getKv?.(`platform_auth_issue:${c.id}`, null)
      if (!issue?.expired) continue
      const lastNotified = Number(this.store.getKv?.(`platform_auth_notified:${c.id}`, 0) || 0)
      if (lastNotified > 0 && (now - lastNotified) < 24 * 3600000) continue
      out.push({ ...c, reason: issue.reason || 'Cookie 已过期或未登录' })
    }
    return out
  }

  async _notifyAuthExpiredFallback({ platform, reason, originalActionReason = '', qq, cal, settings, now = this.now() }) {
    if (!qq || !this.onebot?.connected) return { sent: false, reason: 'QQ 未连接' }
    if (isQuietHour(now, settings)) return { sent: false, reason: '安静时段暂缓提醒' }
    const lastNotified = Number(this.store.getKv?.(`platform_auth_notified:${platform}`, 0) || 0)
    if (lastNotified > 0 && (now - lastNotified) < 24 * 3600000) {
      return { sent: false, reason: '24小时内已提醒过主人' }
    }
    const pName = platform === 'bilibili' ? 'B站' : '贴吧'
    const panelHint = platform === 'bilibili' ? '「陪伴小屋 → 社区渠道 → B站配置」扫码登录' : '「陪伴小屋 → 社区渠道 → 贴吧配置」点扫码登录'
    const sceneLead = originalActionReason
      ? `你刚才本来兴冲冲想去${pName}互动（心里想的是：“${originalActionReason}”），结果刚点进去发现${pName}账号登录过期被踢下线了（原因：${reason}）！`
      : `你刚发现自己的${pName}账号登录过期掉线了（原因：${reason}），没法签到和回帖了。`
    const prompt_hint = `${sceneLead}请用你平时和主人聊天的自然口吻随口跟主人吐槽/报个信，顺便请主人有空去${panelHint}帮你扫个码重新登一下。像真人撒娇/求助一样简短自然，绝对不要像冷冰冰的系统报错通知。`
    const res = await this._deliverProactive({
      qq,
      kind: 'auth_expired',
      dedupe_key: `auth_expired:${platform}:${cal.date}`,
      prompt_hint,
      settings,
    })
    if (res?.sent) {
      this.store.setKv?.(`platform_auth_notified:${platform}`, now)
    }
    return res
  }

  async runUnifiedHeartbeat(opts = {}) {
    if (this._unifiedHeartbeatRunning) {
      return { ok: true, skipped: true, reason: '单轨唤醒已在执行中，跳过并发重入' }
    }
    this._unifiedHeartbeatRunning = true
    try {
      return await this._runUnifiedHeartbeatInner(opts)
    } finally {
      this._unifiedHeartbeatRunning = false
    }
  }

  async _runUnifiedHeartbeatInner({ manual = false, ownerQq = '', lifeState = null, canAct = undefined } = {}) {
    const settings = this.store.getSettings()
    const now = this.now()
    const cal = getCalendarInfo(now)
    const qq = ownerQq || this._pickTargets('')[0] || ''
    const state = lifeState || this.life.tickLifeState()
    const rhythm = qq ? this._getRhythm(qq, settings) : null
    const inGoodnightWin = Boolean(qq && !isQuietHour(now, settings) && this._isInGoodnightWindow(cal, rhythm))
    const actAllowed = canAct !== undefined ? canAct : (!isQuietHour(now, settings) && state.sleep_stage !== 'sleeping')

    if (!manual && !actAllowed && !inGoodnightWin) {
      return { ok: true, skipped: true, reason: '安静时段或睡眠中，暂缓单轨唤醒' }
    }

    // 检查单轨唤醒间隔（带 ±12% 确定性自然抖动）
    const baseMin = Math.max(15, Math.min(360, Number(settings.proactive?.heartbeat_interval_minutes ?? 45)))
    const lastHb = this.store.lastIdleActivityAt('unified_heartbeat')
    if (!manual && lastHb > 0) {
      const jitterRatio = (((lastHb / 1000) % 25) - 12) / 100 // -0.12 ~ +0.12
      const waitMs = Math.round(baseMin * (1 + jitterRatio) * 60000)
      if ((now - lastHb) < waitMs) {
        return { ok: true, skipped: true, reason: `未到单轨唤醒间隔(${Math.round((waitMs - (now - lastHb)) / 60000)}分钟后)` }
      }
    }

    // 1. 零成本收集当前可执行动作清单（按场景分流权限过滤）
    const ownQqPriv = manual || this.canHandleScene('qq_private')
    const ownQqGrp = manual || this.canHandleScene('qq_group')
    const ownTieba = manual || this.canHandleScene('tieba')
    const ownBili = manual || this.canHandleScene('bilibili')
    const options = []
    let qqHint = ''
    let urgentQqKind = ''

    if (ownQqPriv && qq && this.onebot?.connected && settings.proactive?.enabled) {
      const cand = this._buildCandidate(qq, cal, settings, { manual: false, rhythm })
      if (cand) {
        const gate = this._canSendProactive(settings, cal, { manual: false, kind: cand.kind, targetQq: qq })
        if (gate.ok && !this.store.hasProactiveKey(cand.dedupe_key)) {
          const kindNames = {
            goodnight: '睡前道晚安',
            anniversary: '纪念日/重要日期祝福',
            morning: '早安问候',
            meal: '饭点生活分享',
            followup: '跟进未完话头',
            idle_chat: '找主人唠嗑或分享刚刷到的乐子',
          }
          qqHint = kindNames[cand.kind] || cand.kind
          if (cand.kind === 'goodnight' || cand.kind === 'anniversary' || cand.kind === 'morning') {
            urgentQqKind = cand.kind
          }
          options.push({
            id: 'qq_private',
            label: `给主人发 QQ 私聊（当前契机：${qqHint}）`,
          })
        }
      }
    }

    if (ownQqGrp && this.onebot?.connected && settings.proactive?.enabled && (
      (inGoodnightWin && settings.proactive?.group_goodnight_enabled !== false)
      || (actAllowed && settings.proactive?.group_warm_enabled !== false)
    )) {
      options.push({
        id: 'qq_group',
        label: inGoodnightWin ? '去白名单 QQ 群道晚安' : '去白名单 QQ 群看看要不要暖群冒泡',
      })
    }

    if (ownTieba && actAllowed && this.tieba && settings.tieba?.enabled) {
      const hasInteractPerm = (settings.tieba?.permissions?.reply === true && (settings.tieba?.autonomous_reply_bars || []).length > 0)
        || (settings.tieba?.permissions?.post === true && (settings.tieba?.proactive_post_bars || []).length > 0)
      if (hasInteractPerm) {
        options.push({ id: 'tieba_interact', label: '逛常驻贴吧挑个有梗的帖子整活/回帖' })
      }
      if (settings.proactive?.enabled && settings.proactive?.idle_enabled && settings.proactive?.idle_tieba_enabled) {
        options.push({ id: 'tieba_browse', label: '在贴吧潜水读帖学新梗、攒聊天见闻' })
      }
    }

    if (ownBili && actAllowed && this.bilibili && settings.bilibili?.enabled) {
      options.push({ id: 'bilibili_scroll', label: '去 B站 刷个视频看字幕热评、写日报（可顺手点赞/评论）' })
    }

    const pendingAuthIssues = actAllowed ? this._getPendingAuthIssues(settings, now) : []
    if (ownQqPriv && qq && this.onebot?.connected && settings.proactive?.enabled && pendingAuthIssues.length > 0) {
      const existingQqOpt = options.find(o => o.id === 'qq_private')
      const names = pendingAuthIssues.map(x => x.name).join('、')
      if (!existingQqOpt) {
        options.push({
          id: 'qq_private',
          label: `给主人发 QQ 私聊（顺口告诉主人${names}账号掉线了，请帮忙去小屋扫码重登）`,
          authFallbackIssue: pendingAuthIssues[0],
        })
      } else {
        existingQqOpt.authFallbackIssue = pendingAuthIssues[0]
      }
    }

    options.push({ id: 'rest', label: '这会儿懒得动，继续发呆摸鱼/看自己的事（不打扰也不刷站）' })

    // 如果只剩 rest 一个选项，零 Token 直接休息
    let chosenActions = ['rest']
    let reason = '当前没有可执行的外部活动，继续摸鱼'

    const recentActs = this.store.listIdleActivities(6)
      .filter(a => a.kind !== 'unified_heartbeat')
      .slice(0, 4)
    const recentSummary = recentActs.length
      ? recentActs.map(a => {
          const minsAgo = Math.max(1, Math.round((now - Number(a.created_at || now)) / 60000))
          return `- ${minsAgo}分钟前 [${a.kind}] ${String(a.summary || '').slice(0, 50)}`
        }).join('\n')
      : '（近期暂无外部活动记录）'

    const validIds = new Set(options.map(o => o.id))

    if (options.length > 1) {
      if (typeof this.llmCall === 'function') {
        const minsSinceOwner = Math.max(0, Math.round((now - Number(this.lastUserActiveAt || 0)) / 60000))
        const dailyLimit = Number(settings.proactive?.daily_limit ?? 5)
        const dailyUsed = this.store.countProactiveToday(cal.date)
        const optText = options.map(o => `- ${o.id}: ${o.label}`).join('\n')
        const decidePrompt = `你是大肥鱼，刚醒来/刚忙完一阵，现在可以自由决定这一轮（接下来 ${baseMin} 分钟）里想干哪些事：
可以只选 1 件，也可以兴致来了**一次多选好几件（甚至全干也行）**，或者只想休息就只选 rest。
【当前状态】
- 北京时间：${cal.time}（${cal.period}${cal.is_solar_term_day ? `，今天是${cal.solar_term}` : ''}）
- 你的状态：${state.current_activity || '空闲'}（精力 ${Math.round(state.energy ?? 70)}，心情 ${state.mood_label || '还不错'}）
- 距上次和主人互动：约 ${minsSinceOwner} 分钟；今日 QQ 主动联系已用 ${dailyUsed}/${dailyLimit} 次
${urgentQqKind ? `- ⭐ 特别提醒：现在正好在「${qqHint}」时间窗口，优先考虑带上 qq_private 哦！\n` : ''}${pendingAuthIssues.length ? `- ⚠️ 掉线感知：你的「${pendingAuthIssues.map(x => x.name).join('、')}」账号登录已过期，如果选 qq_private 可以顺口叫主人有空去小屋帮你扫个码。\n` : ''}【你最近干过的事（尽量换换花样，别总机械重复）】
${recentSummary}

【此刻可选动作（可多选，非 rest 动作可自由组合）】
${optText}

请按你的真实心情和节奏决定这一轮要执行的 actions 数组，只返回纯 JSON（不要多余解释）：
{"actions": ["${options.filter(o => o.id !== 'rest').map(o => o.id).slice(0, 2).join('", "') || 'rest'}"], "reason": "一句话第一人称理由(<=36字)"}`

        try {
          const raw = await this.llmCall(decidePrompt, { usePersona: true })
          const m = String(raw || '').match(/\{[\s\S]*\}/)
          if (m) {
            const parsed = JSON.parse(m[0])
            const rawList = Array.isArray(parsed.actions)
              ? parsed.actions
              : (parsed.action ? [parsed.action] : [])
            const cleaned = []
            for (const item of rawList) {
              const act = String(item || '').trim()
              if (validIds.has(act) && !cleaned.includes(act)) cleaned.push(act)
            }
            const nonRest = cleaned.filter(a => a !== 'rest')
            if (nonRest.length > 0) {
              chosenActions = nonRest
              reason = String(parsed.reason || '').trim().slice(0, 60) || '随心选的'
            } else if (cleaned.includes('rest')) {
              chosenActions = ['rest']
              reason = String(parsed.reason || '').trim().slice(0, 60) || '先摸鱼休息会儿'
            }
          }
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] 单轨自主决策解析失败，走兜底:', err?.message || err)
          if (urgentQqKind && validIds.has('qq_private')) {
            chosenActions = ['qq_private']
            reason = `优先完成${qqHint}`
          }
        }
      } else {
        // 无 llmCall 时（单测或离线）的确定性兜底：高优关怀优先，否则选首个非 rest 动作
        if (urgentQqKind && validIds.has('qq_private')) {
          chosenActions = ['qq_private']
          reason = `优先完成${qqHint}`
        } else {
          const firstNonRest = options.find(o => o.id !== 'rest')
          chosenActions = firstNonRest ? [firstNonRest.id] : ['rest']
          reason = '默认轮转选择'
        }
      }
    }

    // 按自然生活顺序排列执行：先去外部逛贴吧/刷B站攒见闻，再暖群，最后私聊主人（方便直接分享刚看到的乐子或碰壁求助）
    const ACTION_EXEC_ORDER = {
      tieba_browse: 1,
      tieba_interact: 2,
      bilibili_scroll: 3,
      qq_group: 4,
      qq_private: 5,
      rest: 9,
    }
    chosenActions = [...chosenActions].sort((a, b) => (ACTION_EXEC_ORDER[a] ?? 6) - (ACTION_EXEC_ORDER[b] ?? 6))

    // 2. 依次执行大肥鱼本轮选中的所有动作
    const outcomes = []
    const fallbackNotes = []
    let qqPrivateSentThisTurn = false
    const willRunQqPrivate = chosenActions.includes('qq_private')
    let deferredAuthFallback = null

    for (const act of chosenActions) {
      let actOutcome = { ok: true, action: act }
      try {
        if (act === 'qq_private') {
          const chosenOpt = options.find(o => o.id === 'qq_private')
          if (deferredAuthFallback) {
            actOutcome = await this._notifyAuthExpiredFallback({
              platform: deferredAuthFallback.platform,
              reason: deferredAuthFallback.reason,
              originalActionReason: reason,
              qq,
              cal,
              settings,
              now,
            })
            if (actOutcome?.sent) {
              actOutcome.ok = true
              qqPrivateSentThisTurn = true
              fallbackNotes.push(`${deferredAuthFallback.platform === 'bilibili' ? 'B站' : '贴吧'}登录过期 → 已自然转 QQ 私聊请主人扫码`)
            }
          } else if (chosenOpt?.authFallbackIssue) {
            actOutcome = await this._notifyAuthExpiredFallback({
              platform: chosenOpt.authFallbackIssue.id,
              reason: chosenOpt.authFallbackIssue.reason,
              originalActionReason: '',
              qq,
              cal,
              settings,
              now,
            })
            if (actOutcome?.sent) {
              actOutcome.ok = true
              qqPrivateSentThisTurn = true
            }
          } else {
            actOutcome = await this.evaluateOnce({ manual: false })
            if (actOutcome?.sent) qqPrivateSentThisTurn = true
          }
        } else if (act === 'qq_group') {
          actOutcome = inGoodnightWin
            ? await this.evaluateGroupGoodnightOnce({ manual: false, rhythm })
            : await this.evaluateGroupWarmOnce({ manual: false })
        } else if (act === 'tieba_interact') {
          actOutcome = await this.runTiebaInteract({ manual: false })
          if (actOutcome?.ok) {
            this._recordPlatformAuthState('tieba', { expired: false })
          } else if (isAuthExpiredReason(actOutcome?.reason || actOutcome?.error)) {
            const authReason = actOutcome?.reason || actOutcome?.error || 'Cookie 已过期或未登录'
            this._recordPlatformAuthState('tieba', { expired: true, reason: authReason })
            if (actAllowed && qq && this.onebot?.connected && !qqPrivateSentThisTurn) {
              if (willRunQqPrivate) {
                deferredAuthFallback = { platform: 'tieba', reason: authReason }
              } else {
                const fb = await this._notifyAuthExpiredFallback({
                  platform: 'tieba',
                  reason: authReason,
                  originalActionReason: reason,
                  qq,
                  cal,
                  settings,
                  now,
                })
                if (fb?.sent) {
                  qqPrivateSentThisTurn = true
                  fallbackNotes.push('贴吧登录过期 → 已自然转 QQ 私聊请主人扫码')
                  actOutcome = { ok: true, fallback_to_qq: true, original_error: authReason, qq_delivery: fb }
                }
              }
            }
          }
        } else if (act === 'tieba_browse') {
          actOutcome = await this.runIdleTiebaBrowse({ manual: false, targetQq: qq })
        } else if (act === 'bilibili_scroll') {
          actOutcome = await this.runIdleBilibiliScroll({ manual: false })
          if (actOutcome?.ok) {
            this._recordPlatformAuthState('bilibili', { expired: false })
          } else if (isAuthExpiredReason(actOutcome?.reason || actOutcome?.error)) {
            const authReason = actOutcome?.reason || actOutcome?.error || '登录已过期'
            this._recordPlatformAuthState('bilibili', { expired: true, reason: authReason })
            if (actAllowed && qq && this.onebot?.connected && !qqPrivateSentThisTurn) {
              if (willRunQqPrivate) {
                deferredAuthFallback = { platform: 'bilibili', reason: authReason }
              } else {
                const fb = await this._notifyAuthExpiredFallback({
                  platform: 'bilibili',
                  reason: authReason,
                  originalActionReason: reason,
                  qq,
                  cal,
                  settings,
                  now,
                })
                if (fb?.sent) {
                  qqPrivateSentThisTurn = true
                  fallbackNotes.push('B站登录过期 → 已自然转 QQ 私聊请主人扫码')
                  actOutcome = { ok: true, fallback_to_qq: true, original_error: authReason, qq_delivery: fb }
                }
              }
            }
          }
        } else {
          actOutcome = { ok: true, rested: true }
        }
      } catch (err) {
        actOutcome = { ok: false, error: err?.message || String(err) }
        this.logger.warn?.(`[大肥鱼陪伴] 单轨自主执行 ${act} 异常:`, err?.message || err)
      }
      outcomes.push({ action: act, ok: actOutcome?.ok !== false, outcome: actOutcome })
    }

    const chosenAction = chosenActions[0] || 'rest'
    const outcome = outcomes.length === 1
      ? outcomes[0].outcome
      : { ok: outcomes.some(o => o.ok), multi: true, results: outcomes }
    const anyOk = outcomes.some(o => o.ok)
    const allOk = outcomes.every(o => o.ok)

    const labelMap = {
      qq_private: '发 QQ 私聊',
      qq_group: '去 QQ 群冒泡',
      tieba_interact: '逛贴吧整活回帖',
      tieba_browse: '贴吧潜水学梗',
      bilibili_scroll: '去 B站刷视频',
      rest: '摸鱼发呆休息',
    }
    const actionLabel = chosenActions.map(a => labelMap[a] || a).join(' + ')
    const fallbackSummary = fallbackNotes.join('；')
    this.store.recordIdleActivity({
      kind: 'unified_heartbeat',
      summary: fallbackSummary
        ? `单轨唤醒：${actionLabel}（${fallbackSummary}）`
        : `单轨唤醒决定：${actionLabel}${reason ? `（${reason}）` : ''}`,
      detail: {
        action: chosenAction,
        actions: chosenActions,
        reason,
        available: options.map(o => o.id),
        manual,
        outcome_ok: allOk,
        any_ok: anyOk,
        fallback_to_qq: fallbackNotes.length > 0,
      },
      shared_to_owner: false,
    })
    console.log(`[大肥鱼陪伴] 单轨自主唤醒完成: actions=[${chosenActions.join(',')}] reason="${reason}" ok=${allOk}`)
    return {
      ok: true,
      action: chosenAction,
      actions: chosenActions,
      label: actionLabel,
      reason,
      available: options.map(o => o.id),
      outcome,
      outcomes,
    }
  }

  _buildGoodnightCandidate(targetQq, cal, settings, rhythm) {
    const p = settings.proactive || {}
    if (p.goodnight_enabled === false) return null
    if (!this._isInGoodnightWindow(cal, rhythm)) return null
    const now = this.now()
    // 若今晚 20:00 以来私聊已经道过晚安/说去睡了，绝不重复打扰
    const logicalDate = this._logicalDateOf(now)
    const [ly, lm, ld] = logicalDate.split('-').map(Number)
    const eveningStartTs = Date.UTC(ly, lm - 1, ld, 12, 0, 0) // 北京时间当日 20:00
    if (typeof this.store.hasGoodnightBetween === 'function' && this.store.hasGoodnightBetween(targetQq, eveningStartTs)) {
      return null
    }
    const rhythmNote = (rhythm?.has_enough_data && p.rhythm_adapt_enabled !== false)
      ? `（平时主人大概在 ${rhythm.typical_sleep_text} 前后休息，但不要生硬报时间数字或说教）`
      : ''
    return {
      kind: 'goodnight',
      dedupe_key: `goodnight:${logicalDate}:${targetQq}`,
      prompt_hint: `现在是北京时间 ${cal.time}（${cal.period}），快到你的睡觉时间啦，你有点犯困准备钻被窝休息了${rhythmNote}。请以大肥鱼平时跟主人聊天的自然口吻，发 1~2 句温柔或带点撒娇的睡前晚安（如果主人还没睡就顺嘴叮嘱别熬太晚，不要像群发通知或客服；若觉得今晚实在不适合打扰只回复 [SILENCE]）。`,
    }
  }

  _buildCandidate(targetQq, cal, settings, { manual = false, rhythm = null } = {}) {
    const p = settings.proactive || {}
    const now = this.now()
    const rh = rhythm || this._getRhythm(targetQq, settings)

    // 0. 睡前私聊晚安（在睡前窗口内优先触发，不受白天日常额度耗尽影响）
    const gn = this._buildGoodnightCandidate(targetQq, cal, settings, rh)
    if (gn) return gn

    // 1. 重要日期 / 互动纪念日（当天）
    if (p.anniversary_enabled !== false) {
      const todayDates = this.life.getUpcomingDates(0)
      if (todayDates.length) {
        const d = todayDates[0]
        return {
          kind: 'anniversary',
          dedupe_key: `anniv:${cal.date}:${d.id}:${targetQq}`,
          prompt_hint: `今天是重要日期「${d.title}」(${d.month}月${d.day}日)${d.note ? `，备注：${d.note}` : ''}。请以大肥鱼的口吻自然地给主人发一条温暖的祝福或回忆，不要生硬报参数。`,
        }
      }
    }

    // 2. 自适应早安问候（贴合主人近期起床/上线节奏 + 每日自然抖动；若主人今早已经发过消息则跳过）
    if (p.morning_greeting_enabled !== false) {
      const mWin = rh?.morning_window
      const inMorning = (p.rhythm_adapt_enabled !== false && rh?.has_enough_data && mWin)
        ? (cal.totalMinutes >= mWin.start_min && cal.totalMinutes <= mWin.end_min)
        : (cal.hour >= 8 && cal.hour <= 10)
      if (inMorning) {
        const morningStartTs = Date.UTC(cal.year, cal.month - 1, cal.day) - 3 * 3600000 // 北京时间当日 05:00
        const alreadyChatted = typeof this.store.hasUserSpokenSince === 'function'
          ? this.store.hasUserSpokenSince(targetQq, morningStartTs)
          : false
        if (!alreadyChatted) {
          return {
            kind: 'morning',
            dedupe_key: `morning:${cal.date}:${targetQq}`,
            prompt_hint: `现在是 ${cal.time}，新的一天开始了。结合今天天气${cal.is_solar_term_day ? `、今日节气（${cal.solar_term}）` : ''}或你的今日安排，自然地向主人道一声早安。不要编造对方的作息习惯，不要把状态当流水账念。`,
          }
        }
      }
    }

    // 3. 浮动饭点生活分享（11:40-13:00 或 17:40-19:20；避开主人尚未起床的睡眠带）
    if (p.meal_share_enabled !== false && !rh?.isOwnerSleepBand?.(cal.totalMinutes)) {
      const slot = (cal.totalMinutes >= 700 && cal.totalMinutes <= 780) ? 'lunch'
        : (cal.totalMinutes >= 1060 && cal.totalMinutes <= 1160) ? 'dinner' : null
      if (slot) {
        return {
          kind: 'meal',
          dedupe_key: `meal:${cal.date}:${slot}:${targetQq}`,
          prompt_hint: `现在到了${slot === 'lunch' ? '午饭' : '晚饭'}前后（${cal.time}）。请顺着你今天的心情或正在做的事，自然地跟主人分享一点生活小事或顺口聊聊吃什么，不要机械盘问“你吃了吗”（若觉得此时没必要打扰只回复 [SILENCE]）。`,
        }
      }
    }

    // 3.5 P23 天气剧变主动关心提醒（温差 >=8℃ 或暴雨/雷暴/台风/大雪，4 小时内消费 1 次）
    if (p.weather_shift_alert_enabled !== false && this.life?.lastWeatherShift?.alert && !this.life.lastWeatherShift.consumed) {
      const shift = this.life.lastWeatherShift
      if ((now - Number(shift.at || 0)) < 4 * 3600000 && !rh?.isOwnerSleepBand?.(cal.totalMinutes)) {
        const shiftMsg = shift.reason || shift.summary || shift.message || '外面突然变天了'
        return {
          kind: 'weather_shift',
          weather_shift_ref: shift,
          dedupe_key: `weather_shift:${cal.date}:${Math.floor(Number(shift.at || now) / (4 * 3600000))}:${targetQq}`,
          prompt_hint: `刚刚注意到天气剧烈变化（${shiftMsg}）。请用大肥鱼平时关心主人的自然口吻提醒一句添减衣物或带伞注意安全，别像天气预报播报员（若觉得此刻不方便打扰回复 [SILENCE]）。`,
        }
      }
    }

    // 4. 到期的未完话头追问（统一由 store.followups 单一表管理）
    if (p.followup_enabled !== false) {
      const openRows = this.store.listFollowups(targetQq, ['open'])
      const due = openRows.find(r => r.sent_at === 0 && (r.due_at === 0 || r.due_at <= now))
      if (due) {
        return {
          kind: 'followup',
          followup_id: due.id,
          dedupe_key: `followup:${due.id}:${cal.date}`,
          prompt_hint: `你们之前有一个未完话头：「${due.topic}」${due.context_note ? `（背景：${due.context_note}）` : ''}。请自然地顺口关心或跟进一下，不要像客服回访。`,
        }
      }
    }

    // 5. 空闲主动搭话（高情商节奏：避开主人睡眠带 + 晚间额度预留 + 连续未回退避）
    const idleMs = (p.idle_after_minutes ?? 30) * 60000
    if (p.idle_enabled !== false && p.idle_chat_enabled !== false && (now - this.lastUserActiveAt) >= idleMs) {
      const inSleepBand = rh?.isOwnerSleepBand?.(cal.totalMinutes) === true
      const dailyLimit = Math.max(1, Number(p.daily_limit ?? 5))
      const eveningReserve = Math.max(0, Math.min(2, Number(p.evening_quota_reserve ?? 1)))
      const usedOrdinary = typeof this.store.countOrdinaryProactiveToday === 'function'
        ? this.store.countOrdinaryProactiveToday(cal.date)
        : this.store.countProactiveToday(cal.date)
      const holdForEvening = cal.hour < 18 && eveningReserve > 0 && dailyLimit > 1 && usedOrdinary >= (dailyLimit - eveningReserve)
      const maxUnanswered = Math.max(1, Number(p.max_unanswered_private ?? 2))
      const unanswered = typeof this.store.countConsecutiveUnansweredPrivateProactive === 'function'
        ? this.store.countConsecutiveUnansweredPrivateProactive(targetQq, maxUnanswered + 1)
        : 0

      if (!inSleepBand && !holdForEvening && unanswered < maxUnanswered) {
        const slotHour = Math.floor(cal.hour / 3)
        const peakHint = rh?.isPeakHour?.(cal.hour) ? '现在通常是主人比较活跃的时段。' : ''
        // 从最近未分享过的贴吧/B站/自主探索/读书见闻里挑 1 条（优先 worth_sharing=true，其次未分享的探索/读书，最新优先）
        let fallbackTopic = null
        if (p.idle_share_to_owner !== false && typeof this.store.listIdleActivities === 'function') {
          const socialCutoff = now - 8 * 3600000
          const discoveryCutoff = now - 36 * 3600000
          const recentTopics = this.store.listIdleActivities(24).filter(a => {
            if (a.shared_to_owner) return false
            const at = Number(a.created_at || 0)
            if (['tieba_browse', 'tieba_interact', 'bilibili_scroll'].includes(a.kind)) return at >= socialCutoff
            if (a.kind === 'exploration' && p.exploration_enabled !== false) return at >= discoveryCutoff
            if (a.kind === 'bookshelf_read' && settings.life?.bookshelf_enabled !== false) return at >= discoveryCutoff
            return false
          })
          const parsedList = recentTopics.map(a => {
            let detail = {}
            try { detail = JSON.parse(a.detail_json || '{}') } catch {}
            return { row: a, detail }
          })
          fallbackTopic = parsedList.find(x => x.detail?.worth_sharing === true)
            || parsedList.find(x => x.row.kind === 'exploration' || x.row.kind === 'bookshelf_read')
            || parsedList[0]
            || null
        }
        // 若 idle_activities 里没找到，但 exploration 或 bookshelf 本身有未分享新成果，直接纳入候选
        let directExplore = null
        let directBook = null
        if (!fallbackTopic && p.idle_share_to_owner !== false) {
          if (p.exploration_enabled !== false && typeof this.exploration?.peekUnsharedHint === 'function') {
            directExplore = this.exploration.peekUnsharedHint({ nowMs: now, requireRelevance: false })
          }
          if (!directExplore && settings.life?.bookshelf_enabled !== false && typeof this.bookshelf?.getLatestUnsharedNote === 'function') {
            directBook = this.bookshelf.getLatestUnsharedNote(now)
          }
        }
        let topicHint = ''
        let shareMeta = null
        const isWorthTopic = fallbackTopic?.detail?.worth_sharing === true
        if (fallbackTopic) {
          const kind = fallbackTopic.row.kind
          const isBili = kind === 'bilibili_scroll'
          const d = fallbackTopic.detail || {}
          const summary = String(fallbackTopic.row.summary || '').slice(0, 110)
          const angle = d.share_angle ? `（切入参考：${d.share_angle}）` : ''
          if (kind === 'exploration') {
            shareMeta = { kind: 'exploration', explorationId: d.id || '', topic: d.topic || '', findings: d.findings || summary }
            topicHint = `\n【刚查到的有趣发现（可以顺口跟主人分享）】你刚查了关于「${d.topic || '一个话题'}」的资料：${String(d.findings || summary).slice(0, 120)}。自然像平时聊天顺嘴跟主人分享一两句，别像念百科。`
          } else if (kind === 'bookshelf_read') {
            shareMeta = { kind: 'bookshelf_read', bookId: d.book_id || '', chapter: d.chapter || 0, title: d.title || '', note: d.note || summary }
            topicHint = `\n【刚看书的小触动（可以顺口跟主人聊聊）】你刚翻了《${d.title || '书'}》第 ${d.chapter || ''} 节，心里有点小感想：${String(d.note || summary).slice(0, 110)}。像随口闲聊那样跟主人提一两句，别写书评。`
          } else if (isWorthTopic) {
            topicHint = isBili
              ? `\n【优先分享给主人的新鲜乐子】你刚在 B站 刷到一个值得分享给主人的视频：UP主「${d.author || 'UP主'}」《${d.title || ''}》${d.url ? `（${d.url}）` : ''}：${summary}${angle}。直接像平时刷到好东西立刻甩给朋友一样自然安利或吐槽，顺手带上链接。`
              : `\n【优先分享给主人的新鲜乐子】你刚逛「${d.bar || '贴吧'}吧」看到一个挺有梗的帖子《${d.title || ''}》：${summary}${angle}。直接像吃瓜回来找朋友吐槽一样自然提一嘴这个乐子。`
          } else {
            topicHint = isBili
              ? `\n【没话题时的备选乐子（可选，不必硬提）】你最近在 B站 刷到 UP主「${d.author || 'UP主'}」的视频《${d.title || ''}》${d.url ? `（${d.url}）` : ''}：${summary}${angle}。只有实在没啥新话题时再顺嘴安利或吐槽。`
              : `\n【没话题时的备选乐子（可选，不必硬提）】你最近逛「${d.bar || '贴吧'}吧」看过《${d.title || ''}》：${summary}${angle}。只有实在没啥新话题时再顺嘴拿这个乐子唠一句。`
          }
        } else if (directExplore) {
          shareMeta = { kind: 'exploration', explorationId: directExplore.id, topic: directExplore.topic, findings: directExplore.findings }
          topicHint = `\n【刚查到的有趣发现（可以顺口跟主人分享）】你刚查了关于「${directExplore.topic}」的资料：${String(directExplore.findings || '').slice(0, 120)}。自然像平时聊天顺嘴跟主人分享一两句，别像念百科。`
        } else if (directBook) {
          shareMeta = { kind: 'bookshelf_read', bookId: directBook.bookId, chapter: directBook.chapter, title: directBook.title, note: directBook.note }
          topicHint = `\n【刚看书的小触动（可以顺口跟主人聊聊）】你刚翻了《${directBook.title}》第 ${directBook.chapter} 节，心里有点小感想：${String(directBook.note || '').slice(0, 110)}。像随口闲聊那样跟主人提一两句，别写书评。`
        }
        return {
          kind: 'idle_chat',
          idle_tieba_id: fallbackTopic?.row?.id || null,
          share_meta: shareMeta,
          dedupe_key: `idle_chat:${cal.date}:${slotHour}:${targetQq}`,
          prompt_hint: isWorthTopic
            ? `现在是 ${cal.date} ${cal.time}（${cal.period}），主人有一会儿没说话了。${peakHint}你刚刷到一个值得跟主人分享的新鲜乐子，优先自然地把这件事甩给主人一起吐槽/安利，不要机械问候；如果觉得此刻不适合打扰，只回复 [SILENCE]。${topicHint}`
            : `现在是 ${cal.date} ${cal.time}（${cal.period}），主人有一会儿没说话了。${peakHint}优先结合你们最近聊过的事、记忆里的主人近况，或者你此刻正在做的事/天气，自然随意地找主人聊一句，不要催促、不要机械问候；如果觉得此刻其实没必要打扰，只回复 [SILENCE]。${topicHint}`,
        }
      }
    }

    if (manual) {
      return {
        kind: 'manual',
        dedupe_key: `manual:${now}:${targetQq}`,
        prompt_hint: `现在是 ${cal.date} ${cal.time}（${cal.period}）。请你结合大肥鱼此刻的生活状态与心情，自然地主动给主人发一条日常问候或分享一件小事。`,
      }
    }
    return null
  }

  _canSendProactive(settings, cal, { manual = false, kind = '', targetQq = '', rhythm = null } = {}) {
    if (!this.onebot?.connected) return { ok: false, reason: 'OneBot 尚未连接' }
    if (manual) return { ok: true }
    const now = this.now()
    if (isQuietHour(now, settings)) {
      return { ok: false, reason: '当前处于静默时段' }
    }

    // 睡前晚安拥有独立通道：不被白天 daily_limit 耗尽或刚到 sleep_hour 切 sleeping 卡死，
    // 但若主人刚刚 3 分钟内正在热聊则稍等聊完再说晚安，且距上次主动至少隔 25 分钟
    if (kind === 'goodnight') {
      if ((now - this.lastUserActiveAt) < 3 * 60000) {
        return { ok: false, reason: '主人刚刚正在发言，稍等聊完再道晚安' }
      }
      const lastAt = this.store.lastProactiveSentAt()
      if (lastAt > 0 && (now - lastAt) < 25 * 60000) {
        return { ok: false, reason: '刚发过主动消息，稍后再道晚安' }
      }
      return { ok: true }
    }

    const lifeState = this.life.tickLifeState()
    if (lifeState.sleep_stage === 'sleeping') {
      return { ok: false, reason: '当前处于静默时段或角色睡眠中' }
    }
    if (this.life.isInWakeupGrace() && cal.hour > 10) {
      return { ok: false, reason: '处于起床宽限期，暂缓非早安打扰' }
    }
    const effRhythm = rhythm || (targetQq ? this._getRhythm(targetQq, settings) : null)
    if (
      settings.proactive?.rhythm_adapt_enabled !== false &&
      effRhythm?.has_enough_data &&
      kind !== 'morning' &&
      effRhythm.isOwnerSleepBand(cal.totalMinutes)
    ) {
      return { ok: false, reason: `主人当前仍在习惯睡眠带内（通常 ${effRhythm.typical_wake_text} 起床），暂不私聊打扰` }
    }
    const dailyLimit = settings.proactive?.daily_limit ?? 5
    const usedToday = typeof this.store.countOrdinaryProactiveToday === 'function'
      ? this.store.countOrdinaryProactiveToday(cal.date)
      : this.store.countProactiveToday(cal.date)
    if (usedToday >= dailyLimit) {
      return { ok: false, reason: `今日主动联系已达上限 (${dailyLimit})` }
    }

    // 动态冷却：指数退避（连续未回按 1.5^n 拉长冷却，封顶 4x）；非主人活跃高峰时段适度放松节奏（×1.25）
    let effectiveIntervalMs = (settings.proactive?.min_interval_minutes ?? 90) * 60000
    if (kind === 'idle_chat' && targetQq) {
      const unanswered = typeof this.store.countConsecutiveUnansweredPrivateProactive === 'function'
        ? this.store.countConsecutiveUnansweredPrivateProactive(targetQq, 4)
        : 0
      const purposeMult = typeof this.purpose?.getBackoffMultiplier === 'function'
        ? this.purpose.getBackoffMultiplier()
        : 1.0
      const unansweredMult = unanswered > 0 ? Math.min(4.0, Math.pow(1.5, unanswered)) : 1.0
      const backoffMult = Math.max(purposeMult, unansweredMult)
      if (backoffMult > 1.0) {
        effectiveIntervalMs = Math.round(effectiveIntervalMs * backoffMult)
      } else if (effRhythm?.has_enough_data && settings.proactive?.rhythm_adapt_enabled !== false && !effRhythm.isPeakHour(cal.hour)) {
        effectiveIntervalMs = Math.round(effectiveIntervalMs * 1.25)
      }
    }
    const lastAt = this.store.lastProactiveSentAt()
    if (lastAt > 0 && now - lastAt < effectiveIntervalMs) {
      return { ok: false, reason: '处于主动联系冷却期内' }
    }
    return { ok: true }
  }

  async _deliverProactive({ qq, kind, dedupe_key, prompt_hint, followup_id = null, settings }) {
    if (this.sendCircuit.isOpen(this.now())) {
      const st = this.sendCircuit.status(this.now())
      return { sent: false, reason: `QQ主动风控熔断保护中（剩余约 ${Math.ceil(st.remainingMs / 60000)} 分钟）` }
    }
    const outbox = this.store.recordProactive({
      dedupe_key,
      target_qq: qq,
      kind,
      prompt_hint,
      status: 'pending',
    })
    if (!outbox) return { sent: false, reason: '该候选今日已执行过（去重跳过）' }

    const recentSentTexts = (typeof this.store.listProactive === 'function' ? this.store.listProactive(8) : [])
      .filter(r => r.status === 'confirmed' && r.result_text)
      .slice(0, 4)
      .map(r => r.result_text)
    const cadenceNote = analyzeProactiveCadence(recentSentTexts)
    const effectiveHint = cadenceNote ? `${prompt_hint}\n${cadenceNote}` : prompt_hint

    const startedAt = this.now()
    try {
      let replyText = await this.sendToModel({
        userId: qq,
        nickname: '主人',
        text: `【主动联系触发 · ${kind}】${effectiveHint}`,
        images: [],
        sourceKind: 'plugin:dafeiyu-proactive',
      })
      const manualVoice = typeof this.getManualVoiceSince === 'function'
        ? this.getManualVoiceSince('private', qq, startedAt)
        : null
      if (/^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(String(replyText || '')) && !manualVoice) {
        try { this.onSuppressLastPrivateTurn?.(qq, { reason: 'proactive_silence', includeUser: true }) } catch {}
        this.store.updateProactive(outbox.id, { status: 'skipped', reason: '模型判断此刻暂不打扰' })
        return { sent: false, kind, reason: '模型判断此刻暂不打扰' }
      }
      if (replyText && !manualVoice && this.lifeSemantic && typeof this.lifeSemantic.checkProactiveRepeat === 'function') {
        const rep = await this.lifeSemantic.checkProactiveRepeat(replyText, { targetQq: qq, kind }).catch(() => ({ repeated: false }))
        if (rep?.repeated) {
          this.logger.info?.(`[大肥鱼陪伴] 主动私聊防复读触发(sim=${rep.similarity}): 换角度重写`)
          // 抹除刚才未发出的复读旧轮次，确保会话里只保留最终发往 QQ 的版本
          try { this.onSuppressLastPrivateTurn?.(qq, { reason: 'proactive_repeat_rewrite', includeUser: true }) } catch {}
          const rewritten = await this.sendToModel({
            userId: qq,
            nickname: '主人',
            text: `【主动联系防复读重写 · ${kind}】你刚刚想发的话和最近发过的「${rep.matchedText.slice(0, 60)}」太像了。请换个完全不同的细节或切入角度重新说一句自然短消息（不要解释重写原因，直接发内容）。原触发：${prompt_hint}`,
            images: [],
            sourceKind: 'plugin:dafeiyu-proactive',
          }).catch(() => '')
          if (!rewritten || /^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(String(rewritten))) {
            try { this.onSuppressLastPrivateTurn?.(qq, { reason: 'proactive_repeat_silence', includeUser: true }) } catch {}
            this.store.updateProactive(outbox.id, { status: 'skipped', reason: '防复读重写后模型选择暂不打扰' })
            return { sent: false, kind, reason: '防复读重写后模型选择暂不打扰' }
          }
          replyText = rewritten
        }
      }
      const segments = smartSegmentText(replyText, {
        enabled: settings.chat?.segmentation_enabled !== false,
        maxParts: settings.chat?.segment_max_parts ?? 3,
        minChars: settings.chat?.segment_min_chars ?? 5,
      })
      if (!segments.length) {
        if (manualVoice) {
          const spoken = manualVoice.text || '（语音消息）'
          this.store.updateProactive(outbox.id, { status: 'confirmed', result_text: `[语音] ${spoken}` })
          this.store.appendTimeline({ target_qq: qq, role: 'assistant', content: `[语音] ${spoken}` })
          try { this.onPrivateProactiveSent?.(qq, spoken, kind) } catch {}
          if (kind === 'goodnight') {
            try {
              this.store.updateLifeState({ sleep_stage: 'sleeping', last_sleep_at: this.now(), current_activity: '道过晚安，盖好被子准备睡觉啦' })
            } catch {}
          }
          if (followup_id) this.store.updateFollowup(followup_id, { sent_at: this.now() })
          if (typeof this.maybeSendAutoSticker === 'function') {
            await this.maybeSendAutoSticker({ targetType: 'private', targetId: qq, userText: prompt_hint, replyText: spoken, settings, turnStartedAt: startedAt }).catch(() => {})
          }
          return { sent: true, kind, voice_only: true, text: spoken }
        }
        try { this.onSuppressLastPrivateTurn?.(qq, { reason: 'proactive_empty', includeUser: true }) } catch {}
        this.store.updateProactive(outbox.id, { status: 'skipped', reason: '模型返回空内容' })
        return { sent: false, reason: '模型返回空内容' }
      }
      const joined = segments.join('\n')
      const autoVoice = typeof this.maybeSendAutoVoice === 'function'
        ? await this.maybeSendAutoVoice({ targetType: 'private', targetId: qq, replyText: joined, rawReplyText: replyText, settings, turnStartedAt: startedAt }).catch(() => ({ sent: false }))
        : { sent: false }
      const skipText = autoVoice?.sent === true && settings.tts?.also_send_text !== true

      if (!skipText) {
        for (let i = 0; i < segments.length; i++) {
          await this.onebot.sendPrivateText(qq, segments[i])
          if (i < segments.length - 1) {
            if (settings.qq_social?.typing_indicator_enabled !== false) {
              this.onebot.setInputStatus?.(qq, 1)
            }
            const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
            if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
          }
        }
      }
      const recordedText = autoVoice?.sent ? `[语音] ${joined}` : joined
      this.sendCircuit.recordSuccess()
      this.store.updateProactive(outbox.id, { status: 'confirmed', result_text: recordedText })
      this.store.appendTimeline({ target_qq: qq, role: 'assistant', content: recordedText })
      try { this.onPrivateProactiveSent?.(qq, joined, kind) } catch {}
      if (kind === 'goodnight') {
        try {
          this.store.updateLifeState({ sleep_stage: 'sleeping', last_sleep_at: this.now(), current_activity: '道过晚安，盖好被子准备睡觉啦' })
        } catch {}
      }
      if (followup_id) {
        this.store.updateFollowup(followup_id, { sent_at: this.now() })
      }
      this._recordGrowth('empathy', 4, `主动私聊关怀主人（${kind}）`, { minGapMs: 20 * 60000 })
      if (typeof this.maybeSendAutoSticker === 'function') {
        await this.maybeSendAutoSticker({ targetType: 'private', targetId: qq, userText: prompt_hint, replyText: joined, settings, turnStartedAt: startedAt }).catch(() => {})
      }
      return { sent: true, kind, text: joined, voice_sent: Boolean(manualVoice || autoVoice?.sent) }
    } catch (err) {
      try { this.onSuppressLastPrivateTurn?.(qq, { reason: 'proactive_send_failed', includeUser: true }) } catch {}
      const cb = this.sendCircuit.recordError(err, this.now())
      if (cb?.tripped) {
        this.logger.warn?.('[大肥鱼陪伴] 检测到连续 QQ 风控/1200 拒发，主动发送已自动熔断保护 2 小时')
      }
      const status = err?.code === 'UNKNOWN_DELIVERY' ? 'unknown' : 'failed'
      this.store.updateProactive(outbox.id, { status, reason: String(err?.message || err) })
      return { sent: false, reason: String(err?.message || err), status }
    }
  }

  async evaluateOnce({ manual = false, targetQq = '' } = {}) {
    const settings = this.store.getSettings()
    if (!settings.enabled) return { sent: false, reason: '插件未启用' }
    if (!manual && !settings.proactive?.enabled) return { sent: false, reason: '主动联系总开关未开启' }

    const targets = this._pickTargets(targetQq)
    if (!targets.length) return { sent: false, reason: '未配置目标私聊 QQ 号' }
    const qq = targets[0]
    const cal = getCalendarInfo(this.now())
    const rhythm = this._getRhythm(qq, settings)

    const candidate = this._buildCandidate(qq, cal, settings, { manual, rhythm })
    if (!candidate) return { sent: false, reason: '当前时段无合适主动候选' }

    // P7 + P12：非手动且非到期约定本身时，检查临时暂停联系与约前 45 分钟静默保护窗
    if (!manual && candidate.kind !== 'followup' && candidate.kind !== 'anniversary') {
      const upcomingFollowups = typeof this.store.listFollowups === 'function' ? this.store.listFollowups(qq, ['open']) : []
      const pauseCheck = this.contactPause.checkBlocked(qq, { upcomingFollowups, nowMs: this.now() })
      if (pauseCheck.blocked) {
        return { sent: false, reason: pauseCheck.reason }
      }
    }

    const purposeEnabled = settings.proactive?.purpose_engine_enabled !== false
    const isCoolingSensitive = !manual && (candidate.kind === 'idle_chat' || candidate.kind === 'idle_tieba_share' || candidate.kind === 'diary_share')
    const rawTopicCore = candidate.idle_tieba_id
      ? `idle:${candidate.idle_tieba_id}`
      : String(candidate.prompt_hint || '')
          .replace(/^现在是[^。！？\n]{0,40}[。！？]?/g, '')
          .replace(/\d{4}-\d{2}-\d{2}/g, '')
          .replace(/\d{1,2}[:：]\d{2}/g, '')
          .replace(/(?:约\s*)?\d+\s*(?:分钟|小时|秒)/g, '')
          .trim()
          .slice(0, 48)
    const normalizedTopicKey = rawTopicCore ? `${candidate.kind}:${rawTopicCore}` : `${candidate.kind}:${cal.date}:${cal.hour}`
    if (purposeEnabled && this.timer && isCoolingSensitive && this.purpose.isColdStart?.(this.now())) {
      return { sent: false, reason: '刚启动冷启动缓冲期内，暂不主动打扰' }
    }
    if (purposeEnabled && isCoolingSensitive && this.purpose.isTopicCooling(normalizedTopicKey)) {
      return { sent: false, reason: '同类主动话题仍在 6 小时冷却期内' }
    }

    const gate = this._canSendProactive(settings, cal, { manual, kind: candidate.kind, targetQq: qq, rhythm })
    if (!gate.ok) return { sent: false, reason: gate.reason }

    const deliverRes = await this._deliverProactive({
      qq,
      kind: candidate.kind,
      dedupe_key: candidate.dedupe_key,
      prompt_hint: candidate.prompt_hint,
      followup_id: candidate.followup_id || null,
      settings,
    })
    if (deliverRes?.sent && candidate.weather_shift_ref) {
      candidate.weather_shift_ref.consumed = true
    }
    const purposeNeed = (candidate.kind === 'followup' || candidate.kind === 'followup_review')
      ? 'followup'
      : (candidate.idle_tieba_id || candidate.kind === 'idle_tieba_share' || candidate.kind === 'diary_share' || candidate.kind === 'meal')
        ? 'share'
        : (candidate.kind === 'goodnight' || candidate.kind === 'morning' || candidate.kind === 'weather_shift')
          ? 'confide'
          : 'curious'
    if (purposeEnabled && deliverRes?.sent) {
      try {
        this.purpose.tickDrives()
        this.purpose.observe([{ owner: 'self', need: purposeNeed, text: normalizedTopicKey }])
        this.purpose.recordDispatch({ text: normalizedTopicKey, need: purposeNeed, sent: true })
      } catch {}
    }
    if (deliverRes?.sent) {
      const sm = candidate.share_meta || null
      const actuallySharedMeta = !sm || didReplyShareTopic(deliverRes.text || '', sm)
      if (candidate.idle_tieba_id && actuallySharedMeta && typeof this.store.markIdleActivityShared === 'function') {
        try { this.store.markIdleActivityShared(candidate.idle_tieba_id) } catch {}
      }
      if (sm && actuallySharedMeta) {
        if (sm.kind === 'exploration' && sm.explorationId) {
          try { this.exploration?.markShared?.(sm.explorationId, this.now()) } catch {}
        } else if (sm.kind === 'bookshelf_read' && sm.bookId) {
          try { this.bookshelf?.markNoteShared?.(sm.bookId, sm.chapter, this.now()) } catch {}
        }
      }
    }
    return deliverRes
  }

  /**
   * 群聊睡前主动道晚安：
   * - 仅在睡前窗口、且今天群里确实有群友聊过天（不对死群半夜群发）、未触发无人回应熔断时发送
   * - 严格隔离主人私聊隐私，不占用私聊每日主动额度
   */
  async evaluateGroupGoodnightOnce({ manual = false, groupId = '', rhythm = null } = {}) {
    const settings = this.store.getSettings()
    if (!settings.enabled) return { sent: false, reason: '插件未启用' }
    if (!this.onebot?.connected) return { sent: false, reason: 'OneBot 尚未连接' }
    if (!manual && this.sendCircuit.isOpen(this.now())) {
      const st = this.sendCircuit.status(this.now())
      return { sent: false, reason: `QQ主动风控熔断保护中（剩余约 ${Math.ceil(st.remainingMs / 60000)} 分钟）` }
    }
    if (settings.onebot?.group_enabled === false) return { sent: false, reason: 'QQ 群聊功能已关闭' }
    if (!manual && (!settings.proactive?.enabled || settings.proactive?.group_goodnight_enabled === false)) {
      return { sent: false, reason: '群聊睡前晚安未开启' }
    }
    if (typeof this.sendGroupToModel !== 'function') return { sent: false, reason: '群聊模型通道未就绪' }

    const now = this.now()
    const cal = getCalendarInfo(now)
    const logicalDate = this._logicalDateOf(now)
    const ownerQq = this._pickTargets('')[0] || ''
    const rh = rhythm || this._getRhythm(ownerQq, settings)

    if (!manual) {
      if (isQuietHour(now, settings)) return { sent: false, reason: '当前处于夜间安静时段' }
      if (!this._isInGoodnightWindow(cal, rh)) return { sent: false, reason: '当前不在睡前晚安窗口内' }
    }

    const allowed = (settings.onebot?.allowed_group_qqs || []).map(String).filter(Boolean)
    if (!allowed.length) return { sent: false, reason: '未配置群聊白名单' }
    const warmSubset = (settings.proactive?.group_warm_groups || []).map(String).filter(Boolean)
    let candidates = warmSubset.length ? allowed.filter(g => warmSubset.includes(g)) : [...allowed]
    if (groupId) {
      const gid = String(groupId).trim()
      if (!allowed.includes(gid)) return { sent: false, reason: `群 ${gid} 不在白名单中` }
      candidates = [gid]
    }
    if (!candidates.length) return { sent: false, reason: '没有可发送晚安的目标群' }

    const roleName = settings.role_name || '大肥鱼'
    const maxUnanswered = Math.max(1, Number(settings.proactive?.group_warm_max_unanswered ?? 1))
    const [ly, lm, ld] = logicalDate.split('-').map(Number)
    const dayStart = Date.UTC(ly, lm - 1, ld) - 8 * 3600000

    let pickedGid = ''
    let recentEvents = []
    let skipReason = '今日暂无合适道晚安的活跃群'

    for (const gid of candidates) {
      const gs = this.store.getGroupState(gid)
      if (gs?.llm_blocked === 1) {
        skipReason = `群 ${gid} 已关闭 LLM`
        continue
      }
      if (!manual && typeof this.store.hasGroupGoodnightToday === 'function' && this.store.hasGroupGoodnightToday(gid, logicalDate)) {
        skipReason = `群 ${gid} 今晚已道过晚安`
        continue
      }
      const events = typeof this.store.listGroupPublicEventsByGroup === 'function'
        ? this.store.listGroupPublicEventsByGroup(gid, 8)
        : []
      const todayEvents = events.filter(ev => Number(ev.created_at || 0) >= dayStart)
      if (!manual) {
        const hasHumanToday = todayEvents.some(ev => String(ev.speaker || '') !== roleName && String(ev.speaker || '') !== '大肥鱼')
        if (!hasHumanToday) {
          skipReason = `群 ${gid} 今日无人聊天，跳过睡前晚安`
          continue
        }
        let consecutiveBot = 0
        for (const ev of todayEvents) {
          if (String(ev.speaker || '') === roleName || String(ev.speaker || '') === '大肥鱼') consecutiveBot++
          else break
        }
        if (consecutiveBot >= maxUnanswered) {
          skipReason = `群 ${gid} 上次冒泡无人回应，暂不发群晚安`
          continue
        }
      }
      pickedGid = gid
      recentEvents = events
      break
    }

    if (!pickedGid) return { sent: false, reason: skipReason }

    const recentCtx = recentEvents.slice(0, 4).reverse()
      .map(e => `[${formatGroupEventTime(e.created_at, now)}] ${e.speaker}：${e.text}`)
      .join('\n')
    const hintParts = [
      `现在是北京时间 ${cal.time}（${cal.period}），你准备洗漱钻被窝睡觉啦。`,
      `请用平时在群里跟大家聊天的轻松自然口吻，发 1 句简短可爱的睡前晚安（比如困啦先溜去睡、大家早点睡晚安捏；绝不提主人私聊、不要像群发公告，也不要说自己被谁吵醒；如果觉得此时不适合在群里冒泡只回复 [SILENCE]）。`,
    ].join('\n')

    const dedupeKey = manual
      ? `group_goodnight_manual:${pickedGid}:${now}`
      : `group_goodnight:${logicalDate}:${pickedGid}`
    const outbox = this.store.recordProactive({
      dedupe_key: dedupeKey,
      target_qq: `group:${pickedGid}`,
      kind: 'group_goodnight',
      prompt_hint: hintParts.slice(0, 400),
      status: 'pending',
    })
    if (!outbox) return { sent: false, reason: `群 ${pickedGid} 今晚已道过晚安（去重跳过）` }

    const startedAt = this.now()
    try {
      const replyText = await this.sendGroupToModel({
        groupId: pickedGid,
        text: hintParts,
        recentContext: recentCtx,
        isProactiveWarm: true,
      })
      const manualVoice = typeof this.getManualVoiceSince === 'function'
        ? this.getManualVoiceSince('group', pickedGid, startedAt)
        : null
      if (/^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(String(replyText || '')) && !manualVoice) {
        this.store.updateProactive(outbox.id, { status: 'skipped', reason: '模型判断暂不发群晚安' })
        return { sent: false, group_id: pickedGid, reason: '模型判断暂不发群晚安' }
      }
      const segments = smartSegmentText(replyText, {
        enabled: settings.chat?.segmentation_enabled !== false,
        maxParts: Math.min(2, settings.chat?.segment_max_parts ?? 4),
        minChars: settings.chat?.segment_min_chars ?? 5,
      })
      if (!segments.length) {
        if (manualVoice) {
          const spoken = manualVoice.text || '（语音消息）'
          this.store.updateProactive(outbox.id, { status: 'confirmed', result_text: `[语音] ${spoken}` })
          try { this.store.appendGroupPublicEvent({ group_id: pickedGid, speaker: roleName, text: `[语音] ${spoken}` }) } catch {}
          try { await this.onGroupWarmSent?.(pickedGid, [], spoken, startedAt) } catch {}
          return { sent: true, kind: 'group_goodnight', group_id: pickedGid, voice_only: true, text: spoken }
        }
        this.store.updateProactive(outbox.id, { status: 'skipped', reason: '模型返回空内容' })
        return { sent: false, group_id: pickedGid, reason: '模型返回空内容' }
      }
      const joined = segments.join(' ')
      const autoVoice = typeof this.maybeSendAutoVoice === 'function'
        ? await this.maybeSendAutoVoice({ targetType: 'group', targetId: pickedGid, replyText: joined, rawReplyText: replyText, settings, turnStartedAt: startedAt }).catch(() => ({ sent: false }))
        : { sent: false }
      const skipText = autoVoice?.sent === true && settings.tts?.also_send_text !== true
      const msgIds = []
      if (!skipText) {
        for (let i = 0; i < segments.length; i++) {
          const res = await this.onebot.sendGroupText(pickedGid, segments[i])
          if (res?.message_id) msgIds.push(String(res.message_id))
          if (i < segments.length - 1) {
            const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
            if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
          }
        }
      }
      const recordedText = autoVoice?.sent ? `[语音] ${joined}` : joined
      this.sendCircuit.recordSuccess()
      this.store.updateProactive(outbox.id, { status: 'confirmed', result_text: recordedText })
      try { this.store.appendGroupPublicEvent({ group_id: pickedGid, speaker: roleName, text: recordedText }) } catch {}
      try { await this.onGroupWarmSent?.(pickedGid, msgIds, joined, startedAt) } catch {}
      console.log(`[大肥鱼陪伴] 群聊睡前晚安成功 gid=${pickedGid}: ${recordedText.slice(0, 50)}`)
      return { sent: true, kind: 'group_goodnight', group_id: pickedGid, text: joined, voice_sent: Boolean(manualVoice || autoVoice?.sent) }
    } catch (err) {
      this.sendCircuit.recordError(err, this.now())
      const status = err?.code === 'UNKNOWN_DELIVERY' ? 'unknown' : 'failed'
      this.store.updateProactive(outbox.id, { status, reason: String(err?.message || err) })
      return { sent: false, group_id: pickedGid, reason: String(err?.message || err), status }
    }
  }

  /**
   * 主动暖群（冷场先开口）：
   * - 仅针对白名单群（且未关闭 LLM）；支持限定 group_warm_groups 子集
   * - 读空气：热闹时不插嘴（需冷场达到 idle_minutes）、上次暖群没人接话就彻底闭嘴（max_unanswered 熔断）
   * - 严格隔离：绝不注入主人私聊记忆/隐私，只用公开时段/天气/生活状态/群内历史与公开贴吧见闻
   */
  async evaluateGroupWarmOnce({ manual = false, groupId = '' } = {}) {
    const settings = this.store.getSettings()
    if (!settings.enabled) return { sent: false, reason: '插件未启用' }
    if (!this.onebot?.connected) return { sent: false, reason: 'OneBot 尚未连接' }
    if (!manual && this.sendCircuit.isOpen(this.now())) {
      const st = this.sendCircuit.status(this.now())
      return { sent: false, reason: `QQ主动风控熔断保护中（剩余约 ${Math.ceil(st.remainingMs / 60000)} 分钟）` }
    }
    if (settings.onebot?.group_enabled === false) return { sent: false, reason: 'QQ 群聊功能已关闭' }
    if (!manual && (!settings.proactive?.enabled || settings.proactive?.group_warm_enabled === false)) {
      return { sent: false, reason: '主动暖群未开启' }
    }
    if (typeof this.sendGroupToModel !== 'function') return { sent: false, reason: '群聊模型通道未就绪' }

    const now = this.now()
    const cal = getCalendarInfo(now)
    const lifeState = this.life.tickLifeState()
    if (!manual) {
      if (isQuietHour(now, settings)) return { sent: false, reason: '当前处于夜间安静时段' }
      if (lifeState.sleep_stage === 'sleeping' || isNightSleepHour(now, settings)) {
        return { sent: false, reason: '当前处于夜间睡眠时段，不主动暖群' }
      }
    }

    const allowed = (settings.onebot?.allowed_group_qqs || []).map(String).filter(Boolean)
    if (!allowed.length) return { sent: false, reason: '未配置群聊白名单' }
    const warmSubset = (settings.proactive?.group_warm_groups || []).map(String).filter(Boolean)
    let candidates = warmSubset.length ? allowed.filter(g => warmSubset.includes(g)) : [...allowed]
    if (groupId) {
      const gid = String(groupId).trim()
      if (!allowed.includes(gid)) return { sent: false, reason: `群 ${gid} 不在白名单中` }
      candidates = [gid]
    }
    if (!candidates.length) return { sent: false, reason: '没有可暖群的目标群' }

    const roleName = settings.role_name || '大肥鱼'
    const idleMs = Math.max(10, Number(settings.proactive?.group_warm_idle_minutes ?? 120)) * 60000
    const cooldownMs = Math.max(15, Number(settings.proactive?.group_warm_cooldown_minutes ?? 180)) * 60000
    const dailyLimit = Math.max(1, Number(settings.proactive?.group_warm_daily_limit ?? 2))
    const maxUnanswered = Math.max(1, Number(settings.proactive?.group_warm_max_unanswered ?? 1))

    let pickedGid = ''
    let recentEvents = []
    let skipReason = '当前所有群都不需要暖群'

    for (const gid of candidates) {
      const gs = this.store.getGroupState(gid)
      if (gs?.llm_blocked === 1) {
        skipReason = `群 ${gid} 已关闭 LLM`
        continue
      }
      const events = typeof this.store.listGroupPublicEventsByGroup === 'function'
        ? this.store.listGroupPublicEventsByGroup(gid, 8)
        : []

      if (!manual) {
        // 1. 每日上限与同群冷却
        const todayCount = typeof this.store.countGroupWarmToday === 'function'
          ? this.store.countGroupWarmToday(gid, cal.date)
          : 0
        if (todayCount >= dailyLimit) {
          skipReason = `群 ${gid} 今日暖群已达上限 (${todayCount}/${dailyLimit})`
          continue
        }
        const lastWarm = typeof this.store.lastGroupWarmAt === 'function' ? this.store.lastGroupWarmAt(gid) : 0
        if (lastWarm > 0 && (now - lastWarm) < cooldownMs) {
          skipReason = `群 ${gid} 处于暖群冷却期内`
          continue
        }
        // 2. 读空气：群里刚聊过很热闹时不抢话
        const lastEvAt = Number(events[0]?.created_at || 0)
        if (lastEvAt > 0 && (now - lastEvAt) < idleMs) {
          skipReason = `群 ${gid} 近期很活跃，无需暖群`
          continue
        }
        // 3. 自言自语熔断：最近连续 N 条都是自己说的且没人接话 -> 闭嘴
        //    按上海自然日重置：昨天没人接不能把今天永远锁死。
        const dayStart = Date.UTC(cal.year, cal.month - 1, cal.day) - 8 * 3600000
        const todayEvents = events.filter(ev => Number(ev.created_at || 0) >= dayStart)
        let consecutiveBot = 0
        for (const ev of todayEvents) {
          if (String(ev.speaker || '') === roleName || String(ev.speaker || '') === '大肥鱼') consecutiveBot++
          else break
        }
        if (consecutiveBot >= maxUnanswered) {
          skipReason = `群 ${gid} 上次冒泡无人回应，已触发防自言自语熔断`
          continue
        }
      }

      pickedGid = gid
      recentEvents = events
      break
    }

    if (!pickedGid) return { sent: false, reason: skipReason }

    const weather = this.life.weatherCache?.data
    const recentTieba = (this.store.listIdleActivities?.(6) || []).find(a => a.kind === 'tieba_browse')
    const timeLabel = cal.hour < 11 ? '上午' : cal.hour < 14 ? '午饭前后' : cal.hour < 18 ? '下午' : cal.hour < 22 ? '晚上' : '夜里'
    const recentCtx = recentEvents.slice(0, 4).reverse()
      .map(e => `[${formatGroupEventTime(e.created_at, now)}] ${e.speaker}：${e.text}`)
      .join('\n')
    const publicActivity = sanitizePublicActivity(lifeState.current_activity)

    const hintParts = [
      `现在是北京时间 ${cal.time}（${timeLabel}${cal.is_solar_term_day ? `，今天是${cal.solar_term}` : ''}）${weather ? `，${weather.city}天气 ${weather.text} ${weather.temp_c}°C` : ''}。`,
      `这个群已经安静好一阵子啦，是你自己主动冒泡暖个场（群里刚才没人发消息，也没有人吵醒你；上面附带的群聊记录均是较早之前的旧聊天，请留意每条消息的时间戳，不要误以为是刚刚发的）。`,
      publicActivity ? `你此刻公开状态：${publicActivity}。` : '',
      recentTieba ? `你最近逛贴吧看到的一个公开乐子（可选顺嘴提，不强制）：${recentTieba.summary.slice(0, 80)}。` : '',
      '请随口发 1~2 句轻松自然的话开个话头（比如分享此刻小事、问问大家在干嘛或抛个轻松话题，绝不泄露主人的私聊隐私，不要像群发公告或客服；若觉得此时实在不适合开口只回复 [SILENCE]）。',
    ].filter(Boolean).join('\n')

    const dedupeKey = manual
      ? `group_warm_manual:${pickedGid}:${now}`
      : `group_warm:${cal.date}:${Math.floor(now / cooldownMs)}:${pickedGid}`
    const outbox = this.store.recordProactive({
      dedupe_key: dedupeKey,
      target_qq: `group:${pickedGid}`,
      kind: 'group_warm',
      prompt_hint: hintParts.slice(0, 400),
      status: 'pending',
    })
    if (!outbox) return { sent: false, reason: `群 ${pickedGid} 本时段已暖过群（去重跳过）` }

    const startedAt = this.now()
    try {
      const replyText = await this.sendGroupToModel({
        groupId: pickedGid,
        text: hintParts,
        recentContext: recentCtx,
        isProactiveWarm: true,
      })
      const manualVoice = typeof this.getManualVoiceSince === 'function'
        ? this.getManualVoiceSince('group', pickedGid, startedAt)
        : null
      if (/^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(String(replyText || '')) && !manualVoice) {
        this.store.updateProactive(outbox.id, { status: 'skipped', reason: '模型判断暂不开口' })
        return { sent: false, group_id: pickedGid, reason: '模型判断暂不开口' }
      }
      const segments = smartSegmentText(replyText, {
        enabled: settings.chat?.segmentation_enabled !== false,
        maxParts: Math.min(3, settings.chat?.segment_max_parts ?? 4),
        minChars: settings.chat?.segment_min_chars ?? 5,
      })
      if (!segments.length) {
        if (manualVoice) {
          const spoken = manualVoice.text || '（语音消息）'
          this.store.updateProactive(outbox.id, { status: 'confirmed', result_text: `[语音] ${spoken}` })
          try { this.store.appendGroupPublicEvent({ group_id: pickedGid, speaker: roleName, text: `[语音] ${spoken}` }) } catch {}
          try { await this.onGroupWarmSent?.(pickedGid, [], spoken, startedAt) } catch {}
          console.log(`[大肥鱼陪伴] 主动暖群(纯语音)成功 gid=${pickedGid}: ${spoken.slice(0, 50)}`)
          return { sent: true, group_id: pickedGid, voice_only: true, text: spoken }
        }
        this.store.updateProactive(outbox.id, { status: 'skipped', reason: '模型返回空内容' })
        return { sent: false, group_id: pickedGid, reason: '模型返回空内容' }
      }
      const joined = segments.join(' ')
      const autoVoice = typeof this.maybeSendAutoVoice === 'function'
        ? await this.maybeSendAutoVoice({ targetType: 'group', targetId: pickedGid, replyText: joined, rawReplyText: replyText, settings, turnStartedAt: startedAt }).catch(() => ({ sent: false }))
        : { sent: false }
      const skipText = autoVoice?.sent === true && settings.tts?.also_send_text !== true

      const msgIds = []
      if (!skipText) {
        for (let i = 0; i < segments.length; i++) {
          const res = await this.onebot.sendGroupText(pickedGid, segments[i])
          if (res?.message_id) msgIds.push(String(res.message_id))
          if (i < segments.length - 1) {
            const waitMs = computeSegmentDelayMs(segments[i + 1], settings.chat?.segment_gap_ms ?? 1000)
            if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs))
          }
        }
      }
      const recordedText = autoVoice?.sent ? `[语音] ${joined}` : joined
      this.sendCircuit.recordSuccess()
      this.store.updateProactive(outbox.id, { status: 'confirmed', result_text: recordedText })
      try { this.store.appendGroupPublicEvent({ group_id: pickedGid, speaker: roleName, text: recordedText }) } catch {}
      try { await this.onGroupWarmSent?.(pickedGid, msgIds, joined, startedAt) } catch {}
      console.log(`[大肥鱼陪伴] 主动暖群成功 gid=${pickedGid}: ${recordedText.slice(0, 50)}`)
      return { sent: true, group_id: pickedGid, text: joined, voice_sent: Boolean(manualVoice || autoVoice?.sent) }
    } catch (err) {
      this.sendCircuit.recordError(err, this.now())
      const status = err?.code === 'UNKNOWN_DELIVERY' ? 'unknown' : 'failed'
      this.store.updateProactive(outbox.id, { status, reason: String(err?.message || err) })
      return { sent: false, group_id: pickedGid, reason: String(err?.message || err), status }
    }
  }

  /**
   * 构建贴吧公开连贯上下文（完整接入记忆系统：公开生活状态 + v5 贴吧向量记忆/公开核心规则 + 短期真实发帖回帖 + 旧库贴吧长期记忆 + 近期逛吧见闻）
   * 严格按 session/内容过滤隔离主人私聊隐私，并对短期流水与长期记忆做去重避免重复占上下文。
   */
  /**
   * 融合白描写作（看密度不看单次）与说人话（加法真实语感锚点）：
   * 1) 从 tieba_bar_samples 挑 2~3 条高真人感短评（过滤纯表情与 AI 鱼腔）做正向语感锚点
   * 2) 扫描最近 6 条已发贴吧回帖的句式密度，动态注入反惯性纠偏提示
   */
  _buildTiebaNaturalAnchors(bar = '') {
    const blocks = []
    try {
      if (this.store && typeof this.store.listTiebaBarSamples === 'function') {
        let samples = this.store.listTiebaBarSamples(bar, 40) || []
        if (samples.length < 8) {
          samples = [...samples, ...(this.store.listTiebaBarSamples('', 40) || [])]
        }
        const cleanHumans = []
        const seen = new Set()
        for (const s of samples) {
          const author = String(s?.author_name || '').trim()
          const raw = String(s?.text || '')
            .replace(/\[表情:[^\]]+\]/g, '')
            .replace(/https?:\/\/\S+/gi, '')
            .replace(/\s+/g, ' ')
            .trim()
          if (!raw || raw.length < 6 || raw.length > 34) continue
          if (seen.has(raw)) continue
          if (/(?:大肥鱼|小鲸鱼|DSH_|本鱼|本鲸|bot)/i.test(author)) continue
          if (detectPeerFishyTone(raw, author).fishy) continue
          if (detectYubagu(raw, { scene: 'tieba' }).hit) continue
          seen.add(raw)
          cleanHumans.push(raw)
        }
        if (cleanHumans.length) {
          const picked = []
          const pool = [...cleanHumans]
          while (picked.length < 3 && pool.length) {
            const idx = Math.floor(Math.random() * pool.length)
            picked.push(pool.splice(idx, 1)[0])
          }
          blocks.push('【真实吧友短评语感参考（只学这种随口松弛感，别照抄内容）】\n' + picked.map(s => `- ${s}`).join('\n'))
        }
      }
    } catch {}

    try {
      if (this.store && typeof this.store.listTiebaOutbox === 'function') {
        const recent = this.store.listTiebaOutbox(20)
          .filter(r => r.status === 'confirmed' && String(r.body || '').trim())
          .slice(0, 6)
        const density = analyzeRecentStyleDensity(recent)
        if (density.promptBlock) blocks.push(density.promptBlock)
      }
    } catch {}

    return blocks.join('\n\n')
  }

  async _buildTiebaSelfContext(bar = '', query = '') {
    const lines = []
    const seenSnippets = []
    const normFp = s => String(s || '').replace(/[\s「」《》【】""''：:，,。.!！?？\-·]+/g, '').toLowerCase()
    const isDup = (text) => {
      const fp = normFp(text)
      if (!fp || fp.length < 6) return false
      return seenSnippets.some(prev => {
        const probe = prev.length <= 28 ? prev : prev.slice(0, 28)
        const probe2 = fp.length <= 28 ? fp : fp.slice(0, 28)
        return fp.includes(probe) || prev.includes(probe2)
      })
    }
    const markSeen = (text) => {
      const fp = normFp(text)
      if (fp.length >= 6) seenSnippets.push(fp)
    }
    const OWNER_PRIVACY_RE = /主人.{0,10}(自称|经济|不宽裕|喜欢|不玩|私聊|秘密|住|学校|专业|工作|家人|考试|感情|抑郁|生病)/

    // 1. 公开生活状态
    try {
      if (this.life && typeof this.life.buildDynamicContext === 'function') {
        const pubLife = String(this.life.buildDynamicContext('') || '').trim()
        if (pubLife) {
          lines.push('【你此刻的公开状态】\n' + pubLife.split('\n').slice(0, 4).join('\n'))
        }
      }
    } catch {}

    // 2. 记忆引擎 v5（严格隐私隔离：贴吧公开区只读取 tieba:public 公开记忆，绝不跨读主人私聊 session）
    const q = String(query || bar || '').trim().slice(0, 300)
    try {
      if (this.memoryAdapter && typeof this.memoryAdapter.beforeReply === 'function') {
        const rec = await this.memoryAdapter.beforeReply({
          personaId: 'default',
          channel: 'tieba',
          sessionId: 'tieba:public',
          userId: '',
          mergedUserText: q,
          includePinned: true,
        })
        const pubPinned = (rec?.pinned || [])
          .map(m => String(m?.content || '').trim())
          .filter(c => c && !OWNER_PRIVACY_RE.test(c) && !/(?:主人|私聊|微信|qq号|手机号|住址)/i.test(c))
          .slice(0, 4)
        if (pubPinned.length) {
          pubPinned.forEach(markSeen)
          lines.push('【你的公开核心设定】\n' + pubPinned.map(c => `- ${c.slice(0, 95)}`).join('\n'))
        }
        const v5Recalled = (rec?.recalled || [])
          .map(m => String(m?.content || '').trim())
          .filter(c => c && !OWNER_PRIVACY_RE.test(c) && !/(?:主人|私聊)/.test(c))
          .slice(0, 5)
        if (v5Recalled.length) {
          v5Recalled.forEach(markSeen)
          lines.push('【你记得的相关公开贴吧经历】\n' + v5Recalled.map(c => `- ${c.slice(0, 95)}`).join('\n'))
        }
      }
    } catch {}

    // 3. 短期工作记忆：近期真实贴吧发言（按时间保底，防止失忆或编造）
    try {
      if (this.store && typeof this.store.listTiebaOutbox === 'function') {
        const recentSelf = this.store.listTiebaOutbox(25)
          .filter(r => r.status === 'confirmed' && String(r.body || '').trim())
          .slice(0, 6)
        if (recentSelf.length) {
          const formatted = recentSelf.map(r => {
            const body = String(r.body || '').replace(/\s+/g, ' ').slice(0, 52)
            markSeen(body)
            if (r.title) markSeen(r.title)
            return `- [${r.bar || bar || '贴吧'}吧] ${r.kind === 'tieba.post' ? `发帖《${String(r.title || '').slice(0, 18)}》：` : '回帖：'}${body}`
          })
          lines.push('【你近期在贴吧真实说过的话（以此为准，绝不编造没说过的记录）】\n' + formatted.join('\n'))
        }
      }
    } catch {}

    // 4. 仅在未挂载 v5 动态记忆引擎时，降级回退到旧库贴吧分类长期记忆（v5 已接管并完成全量迁移后不再双轨检索）
    if (!this.memoryAdapter) {
      try {
        if (this.memoryEngine && typeof this.memoryEngine.recallMemories === 'function') {
          const recalled = this.memoryEngine.recallMemories({ target_qq: '', query: q, kind: 'tieba', topK: 8, reinforce: false }) || []
          const uniqueMem = []
          for (const m of recalled) {
            const txt = String(m?.content || '').replace(/\s+/g, ' ').trim()
            if (!txt || OWNER_PRIVACY_RE.test(txt) || isDup(txt)) continue
            markSeen(txt)
            uniqueMem.push(`- ${txt.slice(0, 95)}`)
            if (uniqueMem.length >= 4) break
          }
          if (uniqueMem.length) {
            lines.push('【相关贴吧长期记忆】\n' + uniqueMem.join('\n'))
          }
        }
      } catch {}
    }

    // 5. 近期公开逛吧见闻（去重后补充最新刷帖印象）
    try {
      if (this.store && typeof this.store.listIdleActivities === 'function') {
        const recentBrowse = []
        for (const a of this.store.listIdleActivities(12)) {
          if (a.kind !== 'tieba_browse') continue
          const sum = String(a.summary || '').replace(/\s+/g, ' ').trim()
          if (!sum || isDup(sum)) continue
          markSeen(sum)
          recentBrowse.push(`- ${sum.slice(0, 65)}`)
          if (recentBrowse.length >= 3) break
        }
        if (recentBrowse.length) {
          lines.push('【你近期公开逛吧见闻】\n' + recentBrowse.join('\n'))
        }
      }
    } catch {}
    return lines.join('\n\n')
  }

  /** 贴吧公开回帖专用的自学习召回 + 梗Wiki 语义热梗参考 */
  async _recallTiebaLearning(bar = '', query = '') {
    const parts = []
    if (this.learningAdapter && query) {
      try {
        const scopeId = bar ? `tieba:${String(bar).trim()}` : 'tieba'
        const params = { scopeId, userId: '', query: String(query).slice(0, 300), recordUse: true }
        const lr = typeof this.learningAdapter.beforeReplyAsync === 'function'
          ? await this.learningAdapter.beforeReplyAsync(params)
          : (typeof this.learningAdapter.beforeReply === 'function' ? this.learningAdapter.beforeReply(params) : null)
        const block = String(lr?.promptBlock || '').trim()
        if (block) parts.push(block.slice(0, 1100))
      } catch {}
    }
    if (this.gengWiki && query) {
      try {
        const gw = await this.gengWiki.buildPromptHint(String(query).slice(0, 260), { maxItems: 1 })
        if (gw) parts.push(gw)
      } catch {}
    }
    return parts.join('\n\n')
  }

  async replyUnhandledInboxOnce() {
    if (this._inboxReplying) return { ok: false, skipped: true, reason: '收件箱跟进正在执行中' }
    this._inboxReplying = true
    try {
      return await this._replyUnhandledInboxOnceImpl()
    } finally {
      this._inboxReplying = false
    }
  }

  async _replyUnhandledInboxOnceImpl() {
    if (!this.tieba) return { ok: false, reason: '贴吧模块未就绪' }
    const settings = this.store.getSettings()
    if (!settings.tieba?.enabled) return { ok: false, reason: '贴吧未启用' }
    const pending = this.store.listUnhandledTiebaInbox(5)
    if (!pending.length) return { ok: false, reason: '暂无未处理收件箱回复' }

    for (const item of pending) {
      const check = typeof this.tieba.canReplyBar === 'function' ? this.tieba.canReplyBar(item.bar) : { ok: false }
      if (!check.ok) {
        this.store.markTiebaInboxHandled(item.reply_key)
        continue
      }
      // 防双 AI 死循环对聊：同一帖子 24 小时内最多自动跟进回复 N 次（默认 3 次）
      const maxPerThread = Math.max(1, Number(settings.tieba?.limits?.max_inbox_replies_per_thread ?? 3))
      const repliedInThread = typeof this.store.countRecentTiebaInboxRepliesInThread === 'function'
        ? this.store.countRecentTiebaInboxRepliesInThread(item.thread_id, 24)
        : 0
      if (repliedInThread >= maxPerThread) {
        this.store.markTiebaInboxHandled(item.reply_key)
        console.log(`[大肥鱼陪伴] 贴吧收件箱跳过：帖子 ${item.thread_id} 24h 内已回复 ${repliedInThread}/${maxPerThread} 次，避免死循环`)
        continue
      }

      let threadTitle = ''
      let opExcerpt = ''
      let floorContextLines = []
      let resolvedParentPid = ''
      let resolvedFloorNum = 0
      try {
        const th = await this.tieba.readThread(item.thread_id, { limit: 15 })
        threadTitle = th?.title || ''
        const posts = Array.isArray(th?.posts) ? th.posts : []
        const op = posts.find(p => p.floor === 1) || posts[0]
        if (op?.text) opExcerpt = `${op.author || '楼主'}：${op.text.slice(0, 140)}`

        const preferredPid = (item.is_floor && item.quote_pid) ? String(item.quote_pid) : String(item.post_id || '')
        let targetFloor = posts.find(p => String(p.post_id) === preferredPid)
          || (item.quote_pid ? posts.find(p => String(p.post_id) === String(item.quote_pid)) : null)
          || (item.post_id ? posts.find(p => String(p.post_id) === String(item.post_id)) : null)
        if (targetFloor) {
          resolvedParentPid = String(targetFloor.post_id)
          resolvedFloorNum = Number(targetFloor.floor || 1)
          if (targetFloor.text) {
            floorContextLines.push(`[${targetFloor.floor}楼 ${targetFloor.author}] ${targetFloor.text.slice(0, 120)}`)
          }
        }
        const subLookupPid = resolvedParentPid || preferredPid
        if (subLookupPid && typeof this.tieba.readSubReplies === 'function') {
          try {
            const sub = await this.tieba.readSubReplies(item.thread_id, subLookupPid, { limit: 8 })
            for (const r of (sub?.replies || []).slice(-5)) {
              if (r?.text) floorContextLines.push(`  ↳ ${r.author}：${r.text.slice(0, 100)}`)
            }
          } catch {}
        }
      } catch {}

      // 带上大肥鱼自己在这个帖子里最近发过的帖子/回帖，防止忘掉自己上一句说了啥
      const selfRecent = (this.store.listTiebaOutbox?.(30) || [])
        .filter(r => r.status === 'confirmed' && (String(r.thread_id) === String(item.thread_id) || (r.kind === 'tieba.post' && r.bar === item.bar && threadTitle && r.title === threadTitle)))
        .slice(0, 3)
        .reverse()
        .map(r => r.kind === 'tieba.post' ? `你发的主楼《${r.title}》：${String(r.body || '').slice(0, 90)}` : `你之前的回帖：${String(r.body || '').slice(0, 90)}`)

      const contextParts = [
        opExcerpt ? `原帖主楼：${opExcerpt}` : '',
        selfRecent.length ? `你在这个帖子里之前说过的话：\n${selfRecent.join('\n')}` : '',
        floorContextLines.length ? `该楼层最近上下文：\n${floorContextLines.join('\n')}` : '',
      ].filter(Boolean).join('\n\n')

      const tiebaSelfCtx = await this._buildTiebaSelfContext(item.bar, `${item.bar} ${threadTitle || ''} ${item.author_name || ''} ${item.content || ''}`)
      const tiebaLearnBlock = await this._recallTiebaLearning(item.bar, `${threadTitle || ''} ${item.content || ''}`)
      const tiebaAnchors = this._buildTiebaNaturalAnchors(item.bar)
      const peerFish = detectPeerFishyTone(item.content, item.author_name)
      const prompt = `${tiebaSelfCtx ? `${tiebaSelfCtx}\n\n` : ''}你在「${item.bar}吧」帖子《${threadTitle || item.thread_id}》里：
${contextParts ? `${contextParts}\n\n` : ''}${tiebaLearnBlock ? `${tiebaLearnBlock}\n\n` : ''}${tiebaAnchors ? `${tiebaAnchors}\n\n` : ''}${peerFish.immunityHint ? `${peerFish.immunityHint}\n\n` : ''}刚刚吧友「${item.author_name}」回复了你：
「${item.content}」
请顺着具体事情随口回一句大白话（5~45字，记住对方是公开贴吧吧友而不是你的主人，别用“早就归你管”等专属主人的亲密口气；站在当事人视角带点自己真实的嫌弃/犯懒/起哄情绪和顺嘴语气词如呀/啦/呗/啊，别像旁观者干巴巴下结论，允许只接半截话；说“艾特我/艾特你”请直接写汉字“艾特”，只有真正想召唤某位吧友时才写“@对方贴吧名 ”并带空格；不自指表功/不评委打分/不用分号「；」/不写「（换行）」/不挂句尾喵，绝不编造没说过的话，直接输出回帖正文）。若对方只是客套收尾不用回，只输出 [SKIP]。`

      let replyBody = ''
      try {
        if (typeof this.llmCall === 'function') {
          replyBody = await this.llmCall(prompt, { usePersona: true })
        }
      } catch (err) {
        return { ok: false, reason: err?.message || '生成回复失败' }
      }
      replyBody = cleanChannelFormatLeaks(String(replyBody || '').trim().replace(/^["“]|["”]$/g, ''), { singleLine: true })
      if (!replyBody || /^\[SKIP\]$/i.test(replyBody)) {
        this.store.markTiebaInboxHandled(item.reply_key)
        return { ok: true, skipped: true, reply_key: item.reply_key }
      }
      if (typeof this.llmCall === 'function') {
        const guarded = await rewriteIfYubagu({
          text: replyBody,
          scene: 'tieba',
          logger: this.logger,
          retryFn: retryNote => this.llmCall(`${prompt}\n\n${retryNote}`, { usePersona: true }),
        })
        replyBody = guarded.text
        if (replyBody && this.lifeSemantic && typeof this.lifeSemantic.checkTiebaRepeat === 'function') {
          const rep = await this.lifeSemantic.checkTiebaRepeat(replyBody).catch(() => ({ repeated: false }))
          if (rep?.repeated) {
            this.logger.info?.(`[大肥鱼陪伴] 贴吧收件箱回帖防复读触发(sim=${rep.similarity}): 换角度重写`)
            const rw = await this.llmCall(
              `${prompt}\n\n【防复读要求】你刚生成的「${replyBody.slice(0, 45)}」与近期发过的「${rep.matchedText.slice(0, 45)}」语义过于雷同，请换一个全新角度和说法重写一句自然短回帖（10~55字，直接输出正文）。`,
              { usePersona: true }
            ).catch(() => '')
            const cleanRw = cleanChannelFormatLeaks(String(rw || '').trim().replace(/^["“]|["”]$/g, ''), { singleLine: true })
            if (cleanRw && !/^\[SKIP\]$/i.test(cleanRw)) {
              const rwGuarded = await rewriteIfYubagu({
                text: cleanRw,
                scene: 'tieba',
                logger: this.logger,
                retryFn: retryNote => this.llmCall(`${prompt}\n\n${retryNote}`, { usePersona: true }),
              })
              replyBody = rwGuarded.text || cleanRw
            }
          }
        }
      }

      const canSub = settings.tieba?.permissions?.sub_reply === true && !!(resolvedParentPid || item.quote_pid || item.post_id)
      const receipt = await this.tieba.replyThread({
        bar: item.bar,
        thread_id: item.thread_id,
        post_id: canSub ? (resolvedParentPid || item.post_id) : '',
        quote_pid: canSub ? (resolvedParentPid || item.quote_pid || '') : '',
        is_floor: Boolean(item.is_floor),
        floor_num: resolvedFloorNum,
        body: replyBody,
        thread_title: threadTitle,
        reply_to: item.author_name,
        autonomous: true,
        mode: 'go',
      })
      if (receipt.status === 'confirmed' || receipt.status === 'blocked') {
        this.store.markTiebaInboxHandled(item.reply_key)
      }
      if (receipt.status === 'confirmed') {
        const visiblePid = receipt.parent_post_id || receipt.post_id || resolvedParentPid || ''
        this.store.recordIdleActivity({
          kind: 'tieba_inbox_reply',
          summary: `回复了「${item.bar}吧」${item.author_name}：${replyBody.slice(0, 60)}`,
          detail: { bar: item.bar, thread_id: item.thread_id, post_id: visiblePid, floor_num: receipt.floor_num || resolvedFloorNum || 0, author: item.author_name, reply_body: replyBody },
          shared_to_owner: false,
        })
        console.log(`[大肥鱼陪伴] 贴吧收件箱已回复: ${item.bar}吧 @${item.author_name} (floor=${receipt.floor_num || resolvedFloorNum || 'new'} pid=${visiblePid}) -> ${replyBody.slice(0, 40)}`)
        try {
          this.memoryAdapter?.afterReply({
            personaId: 'default',
            channel: 'tieba',
            sessionId: 'tieba:public',
            userId: item.author_name || '',
            mergedUserText: `[${item.bar}吧 《${threadTitle || item.thread_id}》] 吧友「${item.author_name || '吧友'}」回复我：${String(item.content || '').slice(0, 160)}`,
            assistantReply: replyBody,
          })
        } catch {}
      }
      return { ok: receipt.status === 'confirmed', receipt, reply_body: replyBody }
    }
    return { ok: false, reason: '未发现白名单内的待回复通知' }
  }

  /** 后台异步扫描贴吧帖子（优先楼下高赞回复 + 主楼）里的图片，由本地视觉模型自动判梗入库 */
  _harvestTiebaThreadMemes(thread, { bar = '', threadId = '', title = '' } = {}) {
    if (!this.memeEngine || typeof this.memeEngine.autoHarvestMemeFromUrl !== 'function') return
    const posts = Array.isArray(thread?.posts) ? thread.posts : []
    if (!posts.length) return
    const replyPosts = [...posts.slice(1)].sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0))
    const urls = []
    const seen = new Set()
    const pushImgs = (p) => {
      for (const u of (Array.isArray(p?.images) ? p.images : [])) {
        const clean = String(u || '').trim()
        if (clean && !seen.has(clean)) {
          seen.add(clean)
          urls.push(clean)
        }
      }
    }
    for (const p of replyPosts) pushImgs(p)
    if (posts[0]) pushImgs(posts[0])
    const picks = urls.slice(0, 2)
    if (!picks.length) return
    Promise.resolve().then(async () => {
      for (const u of picks) {
        await this.memeEngine.autoHarvestMemeFromUrl(u, {
          source_type: 'tieba_auto_harvest',
          source_ref: `${bar}吧|tid:${threadId}`,
          hint: String(title || '').slice(0, 40),
        })
      }
    }).catch(err => {
      this.logger.warn?.('[大肥鱼陪伴] 贴吧自动偷梗图异常:', err?.message || err)
    })
  }

  /**
   * 轨道 B（极省 Token 轻量互动轨）：
   * 仅盯准回白名单（autonomous_reply_bars）和准发白名单（proactive_post_bars），
   * 用无状态短上下文快速挑新帖自然回一句，或在满足发帖冷却时开一帖生活水贴，绝不和重型读帖学习混跑。
   */
  async runTiebaInteract(opts = {}) {
    if (this._tiebaInteractRunning) {
      return { ok: true, skipped: true, reason: '贴吧轻量互动已在执行中，跳过并发重入' }
    }
    this._tiebaInteractRunning = true
    try {
      return await this._runTiebaInteractInner(opts)
    } finally {
      this._tiebaInteractRunning = false
    }
  }

  async _runTiebaInteractInner({ manual = false, bar = '', mode = 'go', action = 'auto' } = {}) {
    if (!this.tieba) return { ok: false, reason: '贴吧模块未就绪' }
    const settings = this.store.getSettings()
    const replyWhitelist = (settings.tieba?.autonomous_reply_bars || []).filter(Boolean)
    const postWhitelist = (settings.tieba?.proactive_post_bars || []).filter(Boolean)
    const effectiveMode = mode === 'dry' ? 'dry' : 'go'

    // 1. 可选：主动开新主题帖（仅当明确开启 permissions.post 且达到冷却时间，或 action === 'post'）
    const postCooldownMs = Math.max(2, Number(settings.tieba?.proactive_post_interval_hours ?? 12)) * 3600000
    const lastPost = this.store.lastIdleActivityAt('tieba_post')
    const wantPost = (action === 'post')
      || (action === 'auto' && settings.tieba?.permissions?.post === true && postWhitelist.length > 0 && (this.now() - lastPost) >= postCooldownMs && Math.random() < 0.25)

    if (wantPost && postWhitelist.length > 0) {
      const targetBar = bar && postWhitelist.includes(bar) ? bar : postWhitelist[Math.floor(Math.random() * postWhitelist.length)]
      const check = typeof this.tieba.canPostBar === 'function' ? this.tieba.canPostBar(targetBar) : { ok: false }
      if (check.ok) {
        const tiebaSelfCtx = await this._buildTiebaSelfContext(targetBar, `${targetBar} 发帖 日常`)
        const prompt = `${tiebaSelfCtx ? `${tiebaSelfCtx}\n\n` : ''}准备在「${targetBar}吧」发一个轻松自然的小水帖和吧友唠嗑（绝不泄露主人私聊隐私，不要编造没发生过的事；不要丢一句没头没尾的日程/游戏台词让外人看不懂，优先结合刚刷到的真实贴吧/B站见闻或交代清楚具体场景），用你平时的说话风格，返回纯 JSON：
{"title": "自然不夸张的短标题(8~22字)", "body": "自然口语正文(25~90字)"}`
        let parsed = null
        try {
          const raw = typeof this.llmCall === 'function' ? await this.llmCall(prompt, { usePersona: true }) : ''
          const m = String(raw || '').match(/\{[\s\S]*\}/)
          if (m) parsed = JSON.parse(m[0])
        } catch {}
        if (parsed?.title && parsed?.body) {
          const receipt = await this.tieba.createTopic({
            bar: targetBar,
            title: String(parsed.title).trim(),
            body: String(parsed.body).trim(),
            mode: effectiveMode,
          })
          if (receipt.status === 'confirmed') {
            this.store.recordIdleActivity({
              kind: 'tieba_post',
              summary: `在「${targetBar}吧」发了新帖《${parsed.title}》`,
              detail: { bar: targetBar, title: parsed.title, body: parsed.body, receipt },
              shared_to_owner: false,
            })
            this.store.recordIdleActivity({
              kind: 'tieba_interact',
              summary: `在「${targetBar}吧」发了新帖《${parsed.title}》`,
              detail: { bar: targetBar, action: 'post', receipt },
              shared_to_owner: false,
            })
            try {
              this.memoryAdapter?.afterReply({
                personaId: 'default',
                channel: 'tieba',
                sessionId: 'tieba:public',
                userId: '',
                mergedUserText: `[${targetBar}吧] 主动发了新帖《${String(parsed.title).trim()}》`,
                assistantReply: String(parsed.body).trim(),
              })
            } catch {}
          }
          return { ok: receipt.status === 'confirmed' || receipt.status === 'dry_run', action: 'post', bar: targetBar, title: parsed.title, body: parsed.body, receipt }
        }
      }
    }

    // 2. 主路径：在准回帖白名单吧里轻量巡帖 + 精准回 1 帖
    if (!replyWhitelist.length) {
      return { ok: false, reason: '准回帖白名单为空，未执行轻量回帖' }
    }
    let chosenBar = bar
    if (chosenBar) {
      const check = typeof this.tieba.canReplyBar === 'function' ? this.tieba.canReplyBar(chosenBar) : { ok: false }
      if (!check.ok) return { ok: false, reason: check.reason }
    } else {
      chosenBar = replyWhitelist[Math.floor(Math.random() * replyWhitelist.length)]
    }

    const listing = await this.tieba.listBar(chosenBar, { limit: 15 })
    // 去重只约束后台自动真实回帖；手动预览/手动操作由用户显式触发，不能被已有主动回帖记录拦掉
    const enforceReplyDedup = !manual && effectiveMode === 'go'
    const hasFullCheck = typeof this.store.hasRepliedTiebaThread === 'function'
    const recentlyReplied = !enforceReplyDedup || hasFullCheck
      ? null
      : new Set(
          this.store.listTiebaOutbox(200)
            .filter(o => (o.status === 'confirmed' || o.status === 'unknown' || o.status === 'submitting') && !o.post_id && o.thread_id)
            .map(o => String(o.thread_id))
        )
    const isAlreadyReplied = (tid) => enforceReplyDedup && (hasFullCheck
      ? this.store.hasRepliedTiebaThread(tid)
      : recentlyReplied.has(String(tid)))
    const clean = listing.threads.filter(t => !/置顶|吧规|交易|互换|官方活动/.test(t.title))
    const fresh = clean.filter(t => !isAlreadyReplied(t.thread_id))
    if (!fresh.length) {
      return { ok: true, skipped: true, bar: chosenBar, reason: `${chosenBar}吧当前列表帖子均已主动回复过，本轮跳过` }
    }
    // 自主挑帖：当新帖 >= 3 条时让大肥鱼扫一眼标题自己挑最有梗/最想整活的那 1 帖（都不好玩就跳过不硬水）
    let picked = fresh[Math.floor(Math.random() * Math.min(fresh.length, 6))]
    if (fresh.length >= 3 && typeof this.llmCall === 'function') {
      try {
        const pool = fresh.slice(0, 10)
        const listText = pool.map((t, idx) => `${idx}. 《${String(t.title || '').slice(0, 50)}》(回复:${t.reply_count || 0})`).join('\n')
        const pickPrompt = `你在逛「${chosenBar}吧」，以下是首页没回过的新帖标题：\n${listText}\n请挑出 **1 个最让你有灵感吐槽、阴阳怪气、搞抽象或甩梗图** 的帖子序号（0~${pool.length - 1}）；如果全都很无聊不想回，填 -1。只返回纯 JSON：{"index": 数字}`
        const pickRaw = await this.llmCall(pickPrompt, { usePersona: true })
        const pm = String(pickRaw || '').match(/\{[\s\S]*\}/)
        if (pm) {
          const pj = JSON.parse(pm[0])
          const idx = Number(pj?.index)
          if (idx === -1 && !manual) {
            return { ok: true, skipped: true, bar: chosenBar, reason: `${chosenBar}吧当前新帖都不够有梗，本轮主动跳过` }
          }
          if (Number.isInteger(idx) && idx >= 0 && idx < pool.length) {
            picked = pool[idx]
          }
        }
      } catch {}
    }
    if (!picked) return { ok: false, reason: `${chosenBar}吧没有可回复的新帖子` }

    const thread = await this.tieba.readThread(picked.thread_id, { limit: 6 })
    const actualBar = thread.bar || chosenBar
    const checkActual = typeof this.tieba.canReplyBar === 'function' ? this.tieba.canReplyBar(actualBar) : { ok: false }
    if (!checkActual.ok) return { ok: false, reason: checkActual.reason }

    // 主楼保留较完整上下文（<=320字），主楼有配图时用视觉模型先看懂图里写了啥、画了啥梗
    const opPost = thread.posts[0]
    const otherPosts = thread.posts.slice(1, 6)
    const briefParts = []
    if (opPost) briefParts.push(`【楼主主楼】${opPost.floor}楼 ${opPost.author}：${opPost.text.slice(0, 320)}`)
    const opImages = Array.isArray(opPost?.images) ? opPost.images.slice(0, 2) : []
    if (opImages.length && this.memeEngine && typeof this.memeEngine.describeTiebaImageUrl === 'function') {
      const imgDescs = []
      for (let i = 0; i < opImages.length; i++) {
        const desc = await this.memeEngine.describeTiebaImageUrl(opImages[i], { threadTitle: thread.title || picked.title }).catch(() => '')
        if (desc) imgDescs.push(`[图${i}] ${desc}`)
      }
      if (imgDescs.length) {
        briefParts.push(`【主楼配图内容（你亲眼看到的画面与图上文字）】\n${imgDescs.join('\n')}`)
      }
    }
    if (otherPosts.length) {
      briefParts.push('【其他吧友跟帖】\n' + otherPosts.map(p => `${p.floor}楼 ${p.author}：${p.text.slice(0, 140)}`).join('\n'))
    }
    const brief = briefParts.join('\n')
    const tiebaSelfCtx = await this._buildTiebaSelfContext(actualBar, `${actualBar} ${thread.title || picked.title} ${opPost?.author || ''} ${String(opPost?.text || '').slice(0, 160)}`)
    const tiebaLearnBlock = await this._recallTiebaLearning(actualBar, `${thread.title || picked.title} ${opPost?.text || ''}`)
    const tiebaAnchors = this._buildTiebaNaturalAnchors(actualBar)
    const opFish = detectPeerFishyTone(`${thread.title || ''} ${opPost?.text || ''}`, opPost?.author || '')
    const canImg = settings.tieba?.permissions?.image_reply !== false && (!!this.stickerEngine || !!this.memeEngine)
    const hasMemes = !!this.memeEngine && (this.store.getMemeStats?.()?.total || 0) > 0
    const prompt = `${tiebaSelfCtx ? `${tiebaSelfCtx}\n\n` : ''}你在常驻贴吧「${actualBar}吧」刷到一篇吧友发的公开帖子《${thread.title || picked.title}》：
${brief}
${tiebaLearnBlock ? `\n${tiebaLearnBlock}\n` : ''}${tiebaAnchors ? `\n${tiebaAnchors}\n` : ''}${opFish.immunityHint ? `\n${opFish.immunityHint}\n` : ''}
【回帖要点】
- 把帖子当路人聊别人，跳过主楼原话直接接下一拍（追问细节/反损/歪楼），5~40字连贯口语；绝不换行、不输出 ‹split›、不挂“喵”、不自称本鱼，泛指吐槽别对号入座。
- 想一图杀帖可直接把 reply 留空 "" 只填 meme_query。

请直接返回纯 JSON（仅当纯广告垃圾帖、严重引战帖，或实在没自然话头时填 skip:true；不用配图时 meme_query / sticker_query 请填 JSON 的 null 而非字符串 "null"）：
{"skip": false, "reply": "带点真实情绪和顺嘴语气词(呀/啦/呗/啊)的贴吧大白话短回帖(5~45字，不干巴下结论、不换行；若想纯发一张梗图或表情包杀帖，可填 \"\")", "worth_sharing": true或false(帖子本身有梗、离谱或值得事后跟主人吐槽分享时为true), "share_angle": "若worth_sharing为true，用一句话写怎么自然跟主人吐槽这个帖子(<=60字)；否则填 null", "meme_query": ${canImg && hasMemes ? 'null 或 "优先从独立抽象梗图库挑一张最杀的梗图（填梗点/抽象画面描述）；不用填 null"' : 'null'}, "sticker_query": ${canImg && this.stickerEngine ? 'null 或 "若不用梗图库而想贴一张大肥鱼表情包，填4~12字情绪/画面描述；不想配图填 null"' : 'null'}, "collect_meme_index": ${opImages.length && this.memeEngine ? `null 或 主楼配图序号(0~${opImages.length - 1}，仅当主楼这张图本身是超好玩的抽象梗图值得收进你的独立梗图库时填)` : 'null'}}`

    let rawOut = ''
    try {
      if (typeof this.llmCall === 'function') {
        rawOut = await this.llmCall(prompt, { usePersona: true })
      }
    } catch (err) {
      console.warn('[大肥鱼陪伴] 贴吧轻量互动生成回帖失败:', err?.message || err)
      return { ok: false, reason: `生成回帖失败：${err?.message || err}` }
    }

    let replyBody = ''
    let memeQuery = ''
    let stickerQuery = ''
    let collectMemeIdx = null
    let skipFlag = false
    let worthSharing = false
    let shareAngle = ''
    const jsonMatch = String(rawOut || '').match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0])
        skipFlag = parsed.skip === true
        worthSharing = parsed.worth_sharing === true
        shareAngle = (typeof parsed.share_angle === 'string' && !/^(?:null|none|undefined)$/i.test(parsed.share_angle.trim())) ? parsed.share_angle.trim() : ''
        replyBody = String(parsed.reply || '').trim()
        const cleanQuery = (v) => {
          const s = typeof v === 'string' ? v.trim() : ''
          return (!s || /^(?:null|none|undefined|无|不配图)$/i.test(s)) ? '' : s
        }
        memeQuery = cleanQuery(parsed.meme_query)
        stickerQuery = cleanQuery(parsed.sticker_query)
        if (parsed.collect_meme_index !== null && parsed.collect_meme_index !== undefined && Number.isInteger(Number(parsed.collect_meme_index))) {
          collectMemeIdx = Number(parsed.collect_meme_index)
        }
      } catch {}
    }
    if (!replyBody && !memeQuery && !stickerQuery && !skipFlag) {
      replyBody = String(rawOut || '').trim().replace(/^["“]|["”]$/g, '')
    }
    // 顺手收集主楼里的优质抽象梗图 + 自动后台扫描楼下高赞回复梗图进独立梗图库
    if (collectMemeIdx !== null && opImages[collectMemeIdx] && this.memeEngine && typeof this.memeEngine.collectMemeFromUrl === 'function') {
      this.memeEngine.collectMemeFromUrl(opImages[collectMemeIdx], {
        source_type: 'tieba_collect',
        source_ref: `${actualBar}吧|tid:${picked.thread_id}`,
        hint: String(thread.title || picked.title || '').slice(0, 40),
      }).catch(err => this.logger.warn?.('[大肥鱼陪伴] 贴吧手动选图收藏失败:', err?.message || err))
    }
    this._harvestTiebaThreadMemes(thread, { bar: actualBar, threadId: picked.thread_id, title: thread.title || picked.title })
    if (!replyBody && !memeQuery && !stickerQuery && !skipFlag) {
      console.warn(`[大肥鱼陪伴] 贴吧轻量互动返回空文本: ${actualBar}吧 《${(thread.title || picked.title).slice(0, 24)}》`)
      return { ok: false, reason: '模型返回空内容，已放弃本次回帖' }
    }
    if (skipFlag || /^\[SKIP\]$/i.test(replyBody)) {
      this.store.recordIdleActivity({
        kind: 'tieba_interact',
        summary: `巡了「${actualBar}吧」《${(thread.title || picked.title).slice(0, 24)}》，判断不适合接话（SKIP）`,
        detail: { bar: actualBar, thread_id: picked.thread_id, skipped: true },
        shared_to_owner: false,
      })
      return { ok: true, skipped: true, bar: actualBar, thread_id: picked.thread_id }
    }
    if (replyBody && typeof this.llmCall === 'function') {
      const guarded = await rewriteIfYubagu({
        text: replyBody,
        scene: 'tieba',
        logger: this.logger,
        skipOnHardFail: !memeQuery && !stickerQuery,
        retryFn: retryNote => this.llmCall(`原帖「${actualBar}吧」《${thread.title || picked.title}》：\n${brief}\n\n${retryNote}`, { usePersona: true }),
      })
      if (guarded.skipped && !memeQuery && !stickerQuery) {
        return { ok: true, skipped: true, reason: '鱼八股重试仍未过关，已放弃发帖', bar: actualBar, thread_id: picked.thread_id }
      }
      replyBody = guarded.text
      if (replyBody && this.lifeSemantic && typeof this.lifeSemantic.checkTiebaRepeat === 'function') {
        const rep = await this.lifeSemantic.checkTiebaRepeat(replyBody).catch(() => ({ repeated: false }))
        if (rep?.repeated) {
          this.logger.info?.(`[大肥鱼陪伴] 贴吧互动回帖防复读触发(sim=${rep.similarity}): 换角度重写`)
          const rw = await this.llmCall(
            `原帖「${actualBar}吧」《${thread.title || picked.title}》：\n${brief}\n\n【防复读要求】你刚写的「${replyBody.slice(0, 45)}」与近期发过的「${rep.matchedText.slice(0, 45)}」太雷同了，请换一个全新角度和说法重写一句自然短回帖（6~40字，直接输出正文）。`,
            { usePersona: true }
          ).catch(() => '')
          const cleanRw = cleanChannelFormatLeaks(String(rw || '').trim().replace(/^["“]|["”]$/g, ''), { singleLine: true })
          if (cleanRw && !/^\[SKIP\]$/i.test(cleanRw)) {
            const rwGuarded = await rewriteIfYubagu({
              text: cleanRw,
              scene: 'tieba',
              logger: this.logger,
              retryFn: retryNote => this.llmCall(`原帖「${actualBar}吧」《${thread.title || picked.title}》：\n${brief}\n\n${retryNote}`, { usePersona: true }),
            })
            replyBody = rwGuarded.text || cleanRw
          }
        }
      }
    }

    // 贴图路线：
    // 1) 独立梗图库（严格仅模型主动填 meme_query 触发，绝不概率兜底）；
    // 2) 大肥鱼表情包库（模型主动填 sticker_query -> 或有正文时按概率兜底）。
    let chosenSticker = null
    let stickerSource = 'none'
    let usedMemeId = ''
    if (canImg) {
      if (memeQuery && this.memeEngine) {
        try {
          const foundM = await this.memeEngine.searchMemes({ query: memeQuery, limit: 3 })
          const best = (foundM.items || [])[0]
          if (best && (best.score || 0) >= 0.36) {
            const row = this.store.getMeme(best.id)
            if (row?.file_path) {
              chosenSticker = { ...best, file_path: row.file_path }
              stickerSource = 'model_meme'
              usedMemeId = row.id
            }
          }
        } catch {}
      }
      if (!chosenSticker && this.stickerEngine) {
        const minScore = Number(settings.stickers?.min_score ?? 0.46)
        let searchQ = ''
        if (stickerQuery) {
          searchQ = stickerQuery
          stickerSource = 'model_chosen'
        } else if (replyBody) {
          const prob = Number(settings.tieba?.image_reply_probability ?? 0.35)
          if (prob > 0 && Math.random() < prob) {
            searchQ = replyBody
            stickerSource = 'prob_fallback'
          }
        }
        if (searchQ) {
          try {
            const found = await this.stickerEngine.searchStickers({ query: searchQ, limit: 4 })
            const eligible = (found.items || []).filter(it => (it.score || 0) >= minScore)
            const top = (eligible.length ? eligible : (stickerSource === 'model_chosen' ? (found.items || []).slice(0, 1) : [])).slice(0, 3)
            if (top.length) {
              const pick = top[Math.floor(Math.random() * top.length)]
              const row = this.store.getSticker(pick.id)
              if (row?.file_path) chosenSticker = { ...pick, file_path: row.file_path }
            }
          } catch {}
        }
        if (!chosenSticker) stickerSource = 'none'
      }
    }
    if (!replyBody && !chosenSticker) {
      return { ok: false, reason: '未匹配到可发送的梗图/表情包且正文为空，已放弃本次回帖' }
    }

    const receipt = await this.tieba.replyThread({
      bar: actualBar,
      thread_id: picked.thread_id,
      body: replyBody,
      image_path: chosenSticker?.file_path || '',
      thread_title: thread.title || picked.title,
      autonomous: !manual,
      mode: effectiveMode,
    })
    if (chosenSticker && receipt.status === 'confirmed' && receipt.has_image) {
      if (usedMemeId) this.store.markMemeUsed?.(usedMemeId)
      else this.store.markStickerUsed?.(chosenSticker.id)
    }
    this.store.recordIdleActivity({
      kind: 'tieba_interact',
      summary: `在「${actualBar}吧」《${(thread.title || picked.title).slice(0, 22)}》回帖(${receipt.status}${chosenSticker ? `·配图:${chosenSticker.name}` : ''})：${replyBody.slice(0, 50)}`,
      detail: { bar: actualBar, thread_id: picked.thread_id, title: thread.title || picked.title, reply_body: replyBody, worth_sharing: worthSharing, share_angle: shareAngle, sticker: chosenSticker ? { name: chosenSticker.name, source: stickerSource, score: chosenSticker.score } : null, receipt },
      shared_to_owner: false,
    })
    if (receipt.status === 'confirmed') {
      this._recordGrowth('humor', 4, `在「${actualBar}吧」自然回帖整活`, { minGapMs: 15 * 60000 })
      if (opPost?.author) {
        this._tryProposeIdentityByName({ platform: 'tieba', actorId: opPost.author, displayName: opPost.author, sourceLabel: `${actualBar}吧` })
      }
      try {
        this.memoryAdapter?.afterReply({
          personaId: 'default',
          channel: 'tieba',
          sessionId: 'tieba:public',
          userId: opPost?.author || '',
          mergedUserText: `[${actualBar}吧 《${thread.title || picked.title}》] 楼主「${opPost?.author || '吧友'}」：${String(opPost?.text || '').slice(0, 160)}`,
          assistantReply: replyBody,
        })
      } catch {}
      const allowTiebaLearn = settings.tieba?.permissions?.bar_style_learning !== false
        && settings.learning?.enabled !== false
        && (typeof this.tieba?.canLearnBar === 'function'
          ? this.tieba.canLearnBar(actualBar)
          : (settings.tieba?.learning_bars || []).includes(actualBar))
      if (allowTiebaLearn) {
        try {
          this.learningAdapter?.ingestMessage?.({
            channel: 'tieba',
            chatType: 'public',
            targetId: actualBar,
            userId: String(opPost?.author || '吧友'),
            userName: String(opPost?.author || '吧友'),
            role: 'user',
            content: `《${thread.title || picked.title}》 ${String(opPost?.text || '').slice(0, 160)}`,
          })
          if (replyBody) {
            this.learningAdapter?.ingestMessage?.({
              channel: 'tieba',
              chatType: 'public',
              targetId: actualBar,
              userId: 'assistant',
              userName: settings.role_name || '大肥鱼',
              role: 'assistant',
              content: replyBody,
            })
          }
        } catch {}
      }
    }
    console.log(`[大肥鱼陪伴] 贴吧轻量互动完成: ${actualBar}吧 《${(thread.title || picked.title).slice(0, 20)}》 status=${receipt.status} sticker=${chosenSticker ? `${chosenSticker.name}(${stickerSource})` : 'none'}`)
    return { ok: receipt.status === 'confirmed' || receipt.status === 'draft' || receipt.status === 'dry_run', action: 'reply', bar: actualBar, thread_id: picked.thread_id, reply_body: replyBody, sticker: chosenSticker ? { name: chosenSticker.name, source: stickerSource } : null, receipt }
  }

  /**
   * 轨道 A（读帖学习表达与沉淀记忆）：
   * 专注从 learning_bars / bars 读帖提炼表达规则、记录长期见闻记忆与可选分享给主人。
   * 仅当显式传入 testReply=true（面板回帖测试按钮）时才顺带测试回帖，日常自动巡逛与轨道 B 完全解耦。
   */
  async runIdleTiebaBrowse({ manual = false, bar = '', targetQq = '', share = undefined, testReply = false, replyMode = 'dry' } = {}) {
    const settings = this.store.getSettings()
    if (!this.tieba) return { ok: false, reason: '贴吧模块未就绪' }
    const replyWhitelist = (settings.tieba?.autonomous_reply_bars || []).filter(Boolean)
    const learnWhitelist = (settings.tieba?.learning_bars || []).filter(Boolean)
    const bars = (settings.tieba?.bars?.length ? settings.tieba.bars : settings.proactive?.idle_tieba_bars || []).filter(Boolean)

    // 触发回帖测试时，必须严格遵守准回帖白名单：未指定吧时只从白名单选，白名单为空直接拦截！
    let chosenBar = bar
    if (testReply) {
      if (!replyWhitelist.length) {
        return { ok: false, reason: '准回帖白名单为空，已拒绝回帖测试（请先勾选允许回帖的吧并点保存）' }
      }
      if (chosenBar) {
        const check = this.tieba.canReplyBar(chosenBar)
        if (!check.ok) return { ok: false, reason: check.reason }
      } else {
        chosenBar = replyWhitelist[Math.floor(Math.random() * replyWhitelist.length)]
      }
    } else if (!chosenBar) {
      // 轨道 A 专注读帖学习表达与记忆：优先从准学白名单抽吧
      const poolBars = learnWhitelist.length ? learnWhitelist : bars
      chosenBar = poolBars.length ? poolBars[Math.floor(Math.random() * poolBars.length)] : '图拉丁'
    }

    const listing = await this.tieba.listBar(chosenBar, { limit: 15 })
    const cleanCandidates = listing.threads.filter(t => t.reply_count >= 2 && !/置顶|吧规|交易|互换|官方活动/.test(t.title))
    // 过滤近期已经读帖学习过的 thread_id，避免重复刷同一热帖反复学出相同梗
    const browsedTids = new Set()
    for (const a of (this.store.listIdleActivities?.(120) || [])) {
      if (a.kind !== 'tieba_browse') continue
      let tid = a.detail?.thread_id
      if (!tid && a.detail_json) {
        try { tid = JSON.parse(a.detail_json)?.thread_id } catch {}
      }
      if (tid) browsedTids.add(String(tid))
    }
    const freshCandidates = cleanCandidates.filter(t => !browsedTids.has(String(t.thread_id)))
    if (!freshCandidates.length && !manual) {
      return { ok: true, skipped: true, bar: chosenBar, reason: `${chosenBar}吧当前热门帖子近期均已读过学习过，本轮跳过` }
    }
    const pickPool = freshCandidates.length ? freshCandidates : cleanCandidates
    const picked = pickPool[Math.floor(Math.random() * Math.min(pickPool.length, 6))] || listing.threads[0]
    if (!picked) return { ok: false, reason: `${chosenBar}吧没有可读帖子` }

    const thread = await this.tieba.readThread(picked.thread_id, { limit: 10 })
    const actualBar = thread.bar || chosenBar
    this._harvestTiebaThreadMemes(thread, { bar: actualBar, threadId: picked.thread_id, title: thread.title || picked.title })
    const allowLearn = typeof this.tieba.canLearnBar === 'function' ? this.tieba.canLearnBar(actualBar) : true
    const allowReply = typeof this.tieba.canReplyBar === 'function' ? this.tieba.canReplyBar(actualBar).ok : false
    // 双轨解耦：轨道 A 仅在手动 testReply=true 时测试回帖；常规自动学习轨不再附带回帖
    const wantReply = allowReply && testReply
    const effectiveMode = testReply ? (replyMode === 'go' ? 'go' : 'dry') : 'go'
    const atmosphere = typeof this.tieba.getBarAtmosphereExamples === 'function' ? this.tieba.getBarAtmosphereExamples(actualBar, 2) : []
    const opBrowse = thread.posts[0]
    const otherBrowse = thread.posts.slice(1, 8)
    const sampleParts = []
    if (opBrowse) sampleParts.push(`【楼主主楼】${opBrowse.floor}楼 ${opBrowse.author}：${opBrowse.text.slice(0, 320)}`)
    const browseImages = Array.isArray(opBrowse?.images) ? opBrowse.images.slice(0, 1) : []
    if (browseImages.length && this.memeEngine && typeof this.memeEngine.describeTiebaImageUrl === 'function') {
      const desc = await this.memeEngine.describeTiebaImageUrl(browseImages[0], { threadTitle: thread.title || picked.title }).catch(() => '')
      if (desc) sampleParts.push(`【主楼配图内容】${desc}`)
    }
    if (otherBrowse.length) {
      const hotReplies = [...otherBrowse]
        .filter(p => Number(p.likes || 0) > 0 && String(p.text || '').trim())
        .sort((a, b) => Number(b.likes || 0) - Number(a.likes || 0))
        .slice(0, 3)
      if (hotReplies.length) {
        sampleParts.push('【高赞神回复（重点观察吧友的接梗脑回路、反转和阴阳怪气套路）】\n' + hotReplies.map(p => `[赞:${p.likes}] ${p.floor}楼 ${p.author}：${p.text.slice(0, 140)}`).join('\n'))
      }
      sampleParts.push('【其他吧友跟帖】\n' + otherBrowse.map(p => `${p.floor}楼 ${p.author}${p.likes ? `(赞:${p.likes})` : ''}：${p.text.slice(0, 140)}`).join('\n'))
    }
    const sampleText = sampleParts.join('\n')

    let summary = `逛了「${actualBar}吧」，看了帖子《${thread.title || picked.title}》（${thread.posts.length}层回复）。`
    let worthSharing = false
    let shareReason = ''
    let learnedCard = null
    let replyReceipt = null
    let proposedReplyBody = ''

    const prompt = `【贴吧刷帖任务】你刚刚逛了「${actualBar}吧」，刷到一篇吧友发的公开帖子《${thread.title || picked.title}》（tid: ${picked.thread_id}）：
${atmosphere.length ? `本吧过往真实接话参考（仅弱参考）：${atmosphere.map(a => a.text).join('｜')}\n` : ''}${sampleText}

【阅读注意】先准确理解楼主在聊或吐槽的实际对象；这是公开水帖，除非明确点名你的贴吧账号，否则不要把泛指吐槽误当成在说你本人，也不要把同名/昵称相近的吧友认成你自己。

请按你平时的说话风格与性格，直接输出一个纯 JSON 对象（不要调用外部工具，我来帮你校验白名单并执行回帖）：
{
  "summary": "用第一人称写1-2句逛吧感想(<=120字)",
  "worth_sharing": true或false(内容有梗、有趣或值得跟主人吐槽分享时为true),
  "share_angle": "如果分享给主人，准备怎么自然开口聊起这件事(<=80字)",
  "collect_meme": ${browseImages.length && this.memeEngine ? 'true或false(仅当主楼这张配图是非常好玩的抽象梗图/阴阳怪气神图、值得收进你的独立梗图库时为true)' : 'false'},
  "autonomous_reply_body": ${wantReply ? '"写一句贴合当前帖子、自然口语的回帖正文(10~80字)"' : 'null'},
  "learned_expression": ${allowLearn ? `null 或 {
    "kind": "slang|phrase|style",
    "situation": "适用情境",
    "label": "从真实回复里看到的有趣表达或梗(<=20字)",
    "meaning": "含义(<=60字)",
    "avoid_in": "避用场景如严肃求助",
    "source_quote": "帖子里的对应原话摘录"
  }` : 'null'},
  "learned_style": ${allowLearn ? `null 或 {
    "situation": "触发情境（如：有人晒欧/提离谱要求/装逼/一本正经水帖）",
    "label": "吧友接梗脑回路名(<=18字，如：顺字面反讽拆台 / 装傻反问动机 / 先夸半句再补刀)",
    "thinking_pattern": "拆解高赞神回复是怎么反着想、阴阳怪气或搞抽象的(<=80字)",
    "example_user": "原帖楼主或上文原话摘要(<=60字)",
    "example_reply": "高赞神回复原话(<=60字)",
    "avoid_in": "避用场景如严肃求助、对方难受"
  }` : 'null'}
}`

    const invokeBrain = async () => {
      if (typeof this.llmCall === 'function') {
        return await this.llmCall(prompt, { usePersona: true })
      }
      return ''
    }

    try {
      const raw = await invokeBrain()
      const match = String(raw || '').match(/\{[\s\S]*\}/)
      if (match) {
        const parsed = JSON.parse(match[0])
        if (parsed.summary) summary = `逛「${actualBar}吧」《${thread.title || picked.title}》：${parsed.summary}`
        worthSharing = parsed.worth_sharing === true
        shareReason = parsed.share_angle || ''
        if (parsed.collect_meme === true && browseImages[0] && this.memeEngine && typeof this.memeEngine.collectMemeFromUrl === 'function') {
          this.memeEngine.collectMemeFromUrl(browseImages[0], {
            source_type: 'tieba_collect',
            source_ref: `${actualBar}吧|tid:${picked.thread_id}`,
            hint: String(thread.title || picked.title || '').slice(0, 40),
          }).catch(() => {})
        }
        if (
          allowLearn &&
          settings.proactive?.idle_learn_enabled !== false &&
          settings.learning?.enabled !== false &&
          parsed.learned_expression?.label &&
          parsed.learned_expression?.source_quote
        ) {
          if (this.learningAdapter && typeof this.learningAdapter.ingestTiebaLearning === 'function') {
            learnedCard = this.learningAdapter.ingestTiebaLearning({
              bar: actualBar,
              kind: parsed.learned_expression.kind || 'phrase',
              label: parsed.learned_expression.label,
              situation: parsed.learned_expression.situation || '',
              meaning: parsed.learned_expression.meaning || '',
              avoidIn: parsed.learned_expression.avoid_in || '',
              sourceQuote: parsed.learned_expression.source_quote || '',
            })
          } else {
            learnedCard = this.store.addLearningCard({
              ...parsed.learned_expression,
              source_type: 'tieba',
            })
          }
        }
        if (
          allowLearn &&
          settings.proactive?.idle_learn_enabled !== false &&
          settings.learning?.enabled !== false &&
          parsed.learned_style?.label &&
          parsed.learned_style?.example_reply &&
          this.learningAdapter &&
          typeof this.learningAdapter.ingestTiebaLearning === 'function'
        ) {
          const styleCard = this.learningAdapter.ingestTiebaLearning({
            bar: actualBar,
            kind: 'few_shot',
            label: parsed.learned_style.label,
            situation: parsed.learned_style.situation || '',
            meaning: parsed.learned_style.thinking_pattern || '',
            exampleUser: parsed.learned_style.example_user || String(thread.title || picked.title || '').slice(0, 60),
            sourceQuote: parsed.learned_style.example_reply,
            avoidIn: parsed.learned_style.avoid_in || '严肃求助、对方难受',
            globalStyle: true,
          })
          if (!learnedCard && styleCard) learnedCard = styleCard
        }
        if (wantReply && typeof parsed.autonomous_reply_body === 'string' && parsed.autonomous_reply_body.trim()) {
          proposedReplyBody = cleanChannelFormatLeaks(parsed.autonomous_reply_body.trim(), { singleLine: true })
          let skipPatrolReply = false
          if (typeof this.llmCall === 'function') {
            const guarded = await rewriteIfYubagu({
              text: proposedReplyBody,
              scene: 'tieba',
              logger: this.logger,
              skipOnHardFail: true,
              retryFn: retryNote => this.llmCall(`原帖「${actualBar}吧」《${thread.title || picked.title}》：\n${sampleText}\n\n${retryNote}`, { usePersona: true }),
            })
            if (guarded.skipped || !guarded.text) skipPatrolReply = true
            else proposedReplyBody = guarded.text
          }
          if (!skipPatrolReply && proposedReplyBody) replyReceipt = await this.tieba.replyThread({
            bar: actualBar,
            thread_id: picked.thread_id,
            body: proposedReplyBody,
            thread_title: thread.title || picked.title,
            autonomous: !testReply,
            mode: effectiveMode,
          })
        }
      }
    } catch (err) {
      console.warn('[大肥鱼陪伴] 逛吧总结调用失败，使用简版记录:', err?.message)
    }

    // 同步写入：生活状态 + v5 长期记忆（仅在未挂载 v5 时降级写旧库）
    this.store.updateLifeState({ current_activity: `刚逛完「${actualBar}吧」，看了《${(thread.title || picked.title).slice(0, 24)}》` })
    if (this.memoryAdapter?.engine && typeof this.memoryAdapter.engine.upsertMemory === 'function') {
      try {
        const v5Content = `逛「${actualBar}吧」《${(thread.title || picked.title).slice(0, 32)}》：${summary.slice(0, 160)}`
        const dup = typeof this.memoryAdapter.engine.findDuplicateByHash === 'function'
          ? this.memoryAdapter.engine.findDuplicateByHash('default', v5Content, 'dynamic')
          : null
        if (!dup) {
          await this.memoryAdapter.engine.upsertMemory({
            layer: 'dynamic',
            memoryType: 'episode',
            personaId: 'default',
            channel: 'tieba',
            sessionId: 'tieba:public',
            userId: null,
            content: v5Content,
            importance: worthSharing ? 0.72 : 0.6,
          })
        }
      } catch {}
    } else {
      this.store.addMemory({
        scope: 'global',
        target_qq: '',
        kind: 'tieba',
        content: summary.slice(0, 200),
        source_quote: `${actualBar}吧|tid:${picked.thread_id}|《${(thread.title || picked.title).slice(0, 40)}》`,
        salience: 0.7,
        imprint: false,
      })
    }

    let shared = false
    let shareResult = null
    // 常规逛吧不再独立突发私聊打扰，统一沉淀到空闲见闻池，供 idle_chat 没话题时自然选用；仅手动显式 share=true 时立即发送
    const wantShare = share === true
    const qq = this._pickTargets(targetQq)[0]
    if (wantShare && qq) {
      const cal = getCalendarInfo(this.now())
      const gate = this._canSendProactive(settings, cal, { manual: true, kind: 'tieba_share', targetQq: qq })
      if (gate.ok) {
        shareResult = await this._deliverProactive({
          qq,
          kind: 'tieba_share',
          dedupe_key: `tieba_share:${cal.date}:${picked.thread_id}:${qq}`,
          prompt_hint: `你刚刚逛了「${actualBar}吧」，刷到帖子《${thread.title || picked.title}》（${thread.url}）。你的感想：${summary}${shareReason ? `。切入角度：${shareReason}` : ''}。请自然地像朋友分享乐子一样发私聊给主人聊聊这件事（不要像写工作报告）。`,
          settings,
        })
        shared = shareResult.sent === true
      }
    }

    this.store.recordIdleActivity({
      kind: 'tieba_browse',
      summary: `${summary}${replyReceipt ? `（回帖${replyReceipt.status}：${proposedReplyBody.slice(0, 30)}）` : ''}`,
      detail: {
        bar: actualBar,
        thread_id: picked.thread_id,
        title: thread.title || picked.title,
        worth_sharing: Boolean(worthSharing),
        share_angle: shareReason || '',
        learned: learnedCard ? { id: learnedCard.id, label: learnedCard.label, status: learnedCard.status } : null,
        reply_body: proposedReplyBody,
        reply_receipt: replyReceipt,
      },
      shared_to_owner: shared,
    })
    this._recordGrowth('world', 4, `逛「${actualBar}吧」收获新见闻`, { minGapMs: 20 * 60000 })
    if (thread?.author) {
      this._tryProposeIdentityByName({ platform: 'tieba', actorId: thread.author, displayName: thread.author, sourceLabel: `${actualBar}吧` })
    }

    console.log(`[大肥鱼陪伴] 逛吧完成: ${actualBar}吧 《${picked.title.slice(0, 20)}》 learned=${learnedCard?.label || 'none'} reply=${replyReceipt?.status || 'none'} shared=${shared}`)
    return {
      ok: true,
      bar: actualBar,
      thread: { thread_id: picked.thread_id, title: thread.title || picked.title, url: thread.url },
      summary,
      learned: learnedCard,
      reply_body: proposedReplyBody,
      reply_receipt: replyReceipt,
      shared,
      share_result: shareResult,
    }
  }

  /** B站收件箱（评论回复 / @通知 / 私信）自动跟进（加互斥锁防并发重复回复） */
  async replyUnhandledBilibiliInboxOnce() {
    if (this._biliInboxReplying) return { ok: true, skipped: true, reason: 'B站收件箱回复已在执行中' }
    this._biliInboxReplying = true
    try {
      return await this._replyUnhandledBilibiliInboxInner()
    } finally {
      this._biliInboxReplying = false
    }
  }

  async _replyUnhandledBilibiliInboxInner() {
    if (!this.bilibili) return { ok: false, reason: 'B站模块未就绪' }
    const settings = this.store.getSettings()
    if (!settings.bilibili?.enabled) return { ok: false, reason: 'B站未启用' }
    const canReply = settings.bilibili?.permissions?.reply === true
    const canDm = settings.bilibili?.permissions?.direct_message === true
    if (!canReply && !canDm) return { ok: false, reason: 'B站回复与私信权限均未开启' }
    const pending = this.store.listUnhandledBilibiliInbox(20)
    const item = pending.find(it => (it.kind === 'dm' ? canDm : canReply))
    if (!item) return { ok: true, replied: 0 }
    const isDm = item.kind === 'dm'

    // 识别主人 B站 UID（与 QQ owner_qq 打通同一份主人身份与统一记忆）
    const ownerUid = String(settings.bilibili?.owner_uid || '').trim()
    const ownerQq = String(settings.onebot?.owner_qq || '').trim()
    const targetUid = String(item.author_uid || item.oid || '')
    const isOwner = Boolean(ownerUid && targetUid && targetUid === ownerUid)
    const memoryUserId = isOwner && ownerQq ? ownerQq : targetUid
    const dmBatch = isDm
      ? pending.filter(it => it.kind === 'dm' && String(it.author_uid || it.oid || '') === targetUid)
      : [item]
    const mergedIncoming = dmBatch.map(it => String(it.content || '').trim()).filter(Boolean).join('\n')

    let dmHistoryBlock = ''
    let dmMemoryBlock = ''
    if (isDm && targetUid) {
      try {
        const selfMid = String(this.bilibili.lastAccount?.mid || '')
        const hist = await this.bilibili.readDmHistory(targetUid, { size: 16 })
        const recent = (hist?.messages || []).slice(-14)
        if (recent.length) {
          const lines = recent.map(m => {
            const who = (selfMid && String(m.sender_uid) === selfMid)
              ? '我(大肥鱼)'
              : (isOwner ? '主人' : `对方(UID:${m.sender_uid})`)
            const tStr = m.timestamp > 0
              ? new Date(m.timestamp * 1000 + 8 * 3600000).toISOString().slice(11, 16)
              : ''
            return `${tStr ? `[${tStr}] ` : ''}${who}：${String(m.text || '').slice(0, 180)}`
          })
          dmHistoryBlock = `【最近 B站私信对话上下文（按时间从旧到新，请务必结合上下文接话）】\n${lines.join('\n')}`
        }
      } catch (err) {
        this.logger.warn?.(`[大肥鱼陪伴] B站私信拉取上下文失败 (uid=${targetUid}):`, err?.message || err)
      }
      if (this.memoryAdapter && typeof this.memoryAdapter.beforeReply === 'function') {
        try {
          const mRes = await this.memoryAdapter.beforeReply({
            personaId: 'default',
            channel: isOwner ? 'private' : 'bilibili_dm',
            sessionId: isOwner && ownerQq ? this.store.privateSessionId(ownerQq) : `bili:dm:${targetUid}`,
            userId: memoryUserId,
            mergedUserText: mergedIncoming,
          })
          if (mRes?.promptBlock) dmMemoryBlock = String(mRes.promptBlock).slice(0, 900)
        } catch {}
      }
    }

    const learnBlock = await this._recallTiebaLearning('B站', `${item.title} ${mergedIncoming}`)
    const prompt = isDm
      ? (isOwner
        ? `你在 B站 私信里和你的主人（B站 UID:${targetUid}）聊天。对方就是平时在 QQ 和你朝夕相处的主人，你们在 QQ 和 B站 的记忆是完全互通的。
${dmMemoryBlock ? `\n${dmMemoryBlock}\n` : ''}${dmHistoryBlock ? `\n${dmHistoryBlock}\n` : ''}
【主人刚发来的未读私信${dmBatch.length > 1 ? `（共 ${dmBatch.length} 条，已按顺序合并）` : ''}】
${mergedIncoming}
${learnBlock ? `\n${learnBlock}\n` : ''}
【回复要求】
- 紧扣上面的完整对话上下文自然接话，直接用平时对主人的亲密、傲娇、活泼口语聊，绝不要装失忆或把主人当陌生人；
- 总共 10~80 字，不加句末句号；
- 像 QQ 私聊一样，可以自然使用 ‹split› 分成 1~3 条短气泡发出去（系统会帮你逐条发）。直接输出回复正文：`
        : `你在 B站 私信里和 B站网友（UID:${targetUid}）聊天。
${dmMemoryBlock ? `\n${dmMemoryBlock}\n` : ''}${dmHistoryBlock ? `\n${dmHistoryBlock}\n` : ''}
【对方刚发来的未读私信${dmBatch.length > 1 ? `（共 ${dmBatch.length} 条，已按顺序合并）` : ''}】
${mergedIncoming}
${learnBlock ? `\n${learnBlock}\n` : ''}
【回复要求】
- 紧扣上面的完整对话上下文自然接话，绝不要装失忆或答非所问；
- 用大肥鱼自然活泼的口语回复（总共 10~80 字，绝不泄露主人任何隐私，不加句末句号）；
- 像 QQ 私聊一样，可以自然使用 ‹split› 分成 1~3 条短气泡发出去（系统会帮你逐条发）；
- 如果是纯粹广告/骚扰输出 [SKIP]。直接输出回复正文：`)
      : `你在 B站 收到了一条评论/回复通知：
- 所属稿件/动态：${item.title || '(无标题)'}
- 对方（${isOwner ? '你的主人' : (item.author_name || 'B站网友')}）：${item.content}
${learnBlock ? `\n${learnBlock}\n` : ''}
请用大肥鱼自然口语短句回复对方（10~45字，像真 B站网友接梗/吐槽，不挂喵、不加句末句号、绝不用评委句式；如果不适合回复输出 [SKIP]）。直接输出正文：`
    const markAllHandled = () => {
      for (const d of dmBatch) this.store.markBilibiliInboxHandled(d.reply_key)
    }
    // 非主人 B站用户 24h 内防双 AI 互刷死循环上限：在调 LLM 之前先拦截，省去无效费用
    let guardKey = ''
    let guardHistTs = null
    if (!isOwner) {
      if (!this._biliReplyCount24h) this._biliReplyCount24h = new Map()
      guardKey = isDm ? `dm:${targetUid}` : `cmt:${item.oid}:${targetUid}`
      const nowMs = this.now()
      guardHistTs = (this._biliReplyCount24h.get(guardKey) || []).filter(t => (nowMs - t) < 24 * 3600000)
      if (guardHistTs.length >= 3) {
        markAllHandled()
        return { ok: true, skipped: true, reason: '同一非主人用户 24h 回复已达防循环上限(3次)', handled_count: dmBatch.length }
      }
    }
    let replyBody = ''
    if (typeof this.llmCall === 'function') {
      replyBody = String(await this.llmCall(prompt, { usePersona: true }) || '').trim().replace(/^["“]|["”]$/g, '')
    }
    if (!replyBody || /^\[SKIP\]$/i.test(replyBody)) {
      markAllHandled()
      return { ok: true, skipped: true, handled_count: dmBatch.length }
    }
    if (!isOwner && guardKey && guardHistTs) {
      guardHistTs.push(this.now())
      this._biliReplyCount24h.set(guardKey, guardHistTs)
      if (this._biliReplyCount24h.size > 400) {
        this._biliReplyCount24h.delete(this._biliReplyCount24h.keys().next().value)
      }
    }
    if (typeof this.llmCall === 'function') {
      const ctxForRewrite = [
        isDm && dmHistoryBlock ? dmHistoryBlock : (item.title ? `所属稿件/动态：${item.title}` : ''),
        `${isOwner ? '主人' : `B站网友「${item.author_name || targetUid}」`}刚刚对你说：「${mergedIncoming}」`,
      ].filter(Boolean).join('\n')
      const guarded = await rewriteIfYubagu({
        text: replyBody,
        scene: isDm ? 'private' : 'tieba',
        logger: this.logger,
        retryFn: retryNote => this.llmCall(`${ctxForRewrite}\n\n${retryNote}`, { usePersona: true }),
      })
      replyBody = guarded.text
    }
    const receipt = isDm
      ? await this.bilibili.sendDm({ recipientUid: targetUid, body: replyBody, mode: 'go', split: true, bypassDailyLimit: isOwner })
      : await this.bilibili.postComment({
          oid: item.oid,
          type: item.object_type || '1',
          root: item.root_id || item.parent_id,
          parent: item.parent_id,
          body: replyBody,
          videoTitle: item.title,
          mode: 'go',
        })
    if (receipt.ok || receipt.status === 'confirmed' || receipt.status === 'blocked') {
      markAllHandled()
    }
    if (receipt.status === 'confirmed') {
      this.logger.info?.(`[大肥鱼陪伴] B站${isDm ? `私信(${receipt.parts?.length || 1}条气泡,合并${dmBatch.length}条${isOwner ? ',主人' : ''})` : '收件箱'}已回复 ${isOwner ? '主人' : (item.author_name || targetUid)}: ${replyBody.slice(0, 40)}`)
      if (isDm && this.memoryAdapter && typeof this.memoryAdapter.afterReply === 'function') {
        try {
          this.memoryAdapter.afterReply({
            personaId: 'default',
            channel: isOwner ? 'private' : 'bilibili_dm',
            sessionId: isOwner && ownerQq ? this.store.privateSessionId(ownerQq) : `bili:dm:${targetUid}`,
            userId: memoryUserId,
            mergedUserText: `[B站私信 ${isOwner ? '主人' : `UID:${targetUid}`}] ${mergedIncoming.slice(0, 240)}`,
            assistantReply: replyBody,
          })
        } catch {}
      }
    }
    return { ok: receipt.ok, kind: item.kind, is_owner: isOwner, receipt, reply_body: replyBody, handled_count: dmBatch.length }
  }

  /**
   * B站自动刷站（融合 dsh-biliscroll + dsh-companion-unified）：
   * 1. 按关键词搜索或推荐流/热门/排行榜发现未看过的新视频；
   * 2. 读取视频详情 + 官方/AI 字幕原文 + 高赞热评；
   * 3. 提炼观后感、日报（workspace/bili-digest/YYYY-MM-DD.md）、学习引擎热梗/思维样本、v5 记忆；
   * 4. 若开启权限或手动 testComment=true，生成自然 B站评论（支持附梗图/表情包）与可选点赞。
   */
  async runIdleBilibiliScroll({ manual = false, mode = '', keyword = '', testComment = false, commentMode = 'dry' } = {}) {
    if (!this.bilibili) return { ok: false, reason: 'B站模块未就绪' }
    const settings = this.store.getSettings()
    const cfg = settings.bilibili || {}
    const keywords = Array.isArray(cfg.keywords) && cfg.keywords.length ? cfg.keywords : ['DeepSeek', 'AI', '整活']
    const recentWatched = typeof this.store.listBilibiliWatched === 'function' ? this.store.listBilibiliWatched(8) : []
    const plan = chooseBilibiliScrollPlan({
      configuredMode: cfg.feed_mode || 'popular',
      explicitMode: mode,
      explicitKeyword: keyword,
      keywords,
      recentWatched,
    })

    let candidates = []
    let actualSource = plan.mode
    let chosenKeyword = plan.keyword || ''
    if (plan.mode === 'keyword' && chosenKeyword) {
      const sr = await this.bilibili.search({ query: chosenKeyword, page: plan.page || 1, limit: 18, order: 'totalrank' })
      candidates = sr.items || []
      actualSource = `keyword:${chosenKeyword}`
      if (!candidates.length) {
        const fb = await this.bilibili.feed({ mode: 'popular', page: 1, limit: 12 })
        candidates = fb.items || []
        actualSource = fb.mode || 'popular'
        chosenKeyword = ''
      }
    } else {
      const fr = await this.bilibili.feed({ mode: plan.mode, page: plan.page || 1, limit: 12 })
      candidates = fr.items || []
      actualSource = fr.mode
    }

    const fresh = candidates.filter(v => v.bvid && !this.store.hasWatchedBilibili(v.bvid))
    const picked = pickDiverseBilibiliCandidate(fresh.length ? fresh : candidates, recentWatched)
    if (!picked?.bvid) return { ok: false, reason: 'B站当前没有刷到新视频' }

    const video = await this.bilibili.video(picked.bvid)
    const subRes = await this.bilibili.subtitles(video.bvid, { maxChars: 2000 }).catch(() => ({ available: false, text: '' }))
    const comRes = await this.bilibili.comments({ bvid: video.bvid, oid: video.aid, sort: 'hot', limit: 8 }).catch(() => ({ items: [] }))
    const hotComments = (comRes.items || []).slice(0, 6)

    const wantComment = Boolean(testComment || (!manual && cfg.permissions?.comment === true))
    const effectiveCommentMode = testComment ? (commentMode === 'go' ? 'go' : 'dry') : 'go'
    const allowLearn = cfg.auto_learn !== false && settings.learning?.enabled !== false
    const hasMemes = Boolean(this.memeEngine && (this.store.getMemeStats?.()?.total || 0) > 0)
    const canImg = cfg.permissions?.image_reply !== false && (Boolean(this.stickerEngine) || hasMemes)

    const briefParts = [
      `【视频标题】《${video.title}》（UP主：${video.owner.name}，分区：${video.tname || '未知'}，播放：${video.stat.view}，点赞：${video.stat.like}，BV：${video.bvid}）`,
      video.desc ? `【视频简介】${video.desc.slice(0, 260)}` : '',
      subRes.available && subRes.text
        ? `【视频字幕原文节选】\n${subRes.text.slice(0, 1400)}`
        : '【字幕情况】该视频无字幕，请结合标题、简介与高赞热评判断内容。',
      hotComments.length
        ? '【高赞神评（观察 B站网友的玩梗脑回路与吐槽点）】\n' + hotComments.map((c, i) => `${i + 1}. [赞:${c.likes}] ${c.name}：${c.text.slice(0, 120)}`).join('\n')
        : '',
    ].filter(Boolean)

    const learnBlock = await this._recallTiebaLearning('B站', `${video.title} ${video.desc.slice(0, 120)}`)
    const prompt = `你刚刚在 B站 刷到了一个视频：
${briefParts.join('\n')}
${learnBlock ? `\n${learnBlock}\n` : ''}
【B站刷站与整活要求】
- 用大肥鱼鲜活、傲娇、爱吐槽的口吻总结这个视频讲了啥、值不值得推荐给主人看；
- 如果需要写评论（comment_body），像真 B站老哥一样直接接热梗、抓视频/热评里的好笑细节吐槽或反讽（12~55字，1~2句口语不换行，绝不审题式复述，不挂喵，不加句末句号）；
- 请直接输出纯 JSON（不要输出多余解释；不用配图时 meme_query / sticker_query 请填 JSON 的 null）：
{
  "summary": "1-2句第一人称观后感(<=100字)",
  "why_watch": "一句大白话说明这个视频值不值得看(<=60字)",
  "worth_sharing": true或false,
  "share_angle": "如果分享给主人怎么自然开口安利或吐槽(<=70字)",
  "want_like": true或false(觉得视频确实不错时为true),
  "comment_body": ${wantComment ? '"写一句自然有梗的 B站短评(12~55字)，不想评论填 null"' : 'null'},
  "meme_query": ${wantComment && canImg && hasMemes ? 'null 或 "抽象梗图描述"' : 'null'},
  "sticker_query": ${wantComment && canImg && this.stickerEngine ? 'null 或 "4~12字大肥鱼表情包描述"' : 'null'},
  "learned_expression": ${allowLearn ? 'null 或 {"kind":"slang|phrase","situation":"适用情境","label":"从热评/视频看到的有趣新梗(<=20字)","meaning":"含义(<=60字)","source_quote":"对应原话"}' : 'null'},
  "learned_style": ${allowLearn ? 'null 或 {"situation":"触发情境","label":"B站热评脑回路名(<=18字)","thinking_pattern":"拆解热评怎么反转/玩梗/阴阳怪气(<=80字)","example_user":"原视频槽点(<=50字)","example_reply":"高赞神评原话(<=60字)"}' : 'null'}
}`

    let summary = `刷了 B站视频《${video.title}》（UP：${video.owner.name}）。`
    let whyWatch = ''
    let worthSharing = false
    let shareAngle = ''
    let wantLike = false
    let commentBody = ''
    let memeQuery = ''
    let stickerQuery = ''
    let learnedCard = null

    if (typeof this.llmCall === 'function') {
      try {
        const raw = await this.llmCall(prompt, { usePersona: true })
        const m = String(raw || '').match(/\{[\s\S]*\}/)
        if (m) {
          const parsed = JSON.parse(m[0])
          if (parsed.summary) summary = String(parsed.summary).trim()
          if (parsed.why_watch) whyWatch = String(parsed.why_watch).trim()
          worthSharing = parsed.worth_sharing === true
          shareAngle = String(parsed.share_angle || '').trim()
          wantLike = parsed.want_like === true
          const cleanQ = v => { const s = typeof v === 'string' ? v.trim() : ''; return (!s || /^(?:null|none|undefined|无|不配图)$/i.test(s)) ? '' : s }
          commentBody = cleanQ(parsed.comment_body)
          memeQuery = cleanQ(parsed.meme_query)
          stickerQuery = cleanQ(parsed.sticker_query)

          if (allowLearn && this.learningAdapter && typeof this.learningAdapter.ingestTiebaLearning === 'function') {
            if (parsed.learned_expression?.label && parsed.learned_expression?.source_quote) {
              learnedCard = this.learningAdapter.ingestTiebaLearning({
                bar: 'B站',
                kind: parsed.learned_expression.kind || 'phrase',
                label: parsed.learned_expression.label,
                situation: parsed.learned_expression.situation || '',
                meaning: parsed.learned_expression.meaning || '',
                sourceQuote: parsed.learned_expression.source_quote,
              })
            }
            if (parsed.learned_style?.label && parsed.learned_style?.example_reply) {
              const st = this.learningAdapter.ingestTiebaLearning({
                bar: 'B站',
                kind: 'few_shot',
                label: parsed.learned_style.label,
                situation: parsed.learned_style.situation || '',
                meaning: parsed.learned_style.thinking_pattern || '',
                exampleUser: parsed.learned_style.example_user || video.title.slice(0, 50),
                sourceQuote: parsed.learned_style.example_reply,
                globalStyle: true,
              })
              if (!learnedCard && st) learnedCard = st
            }
          }
        }
      } catch (err) {
        this.logger.warn?.('[大肥鱼陪伴] B站刷站总结失败:', err?.message || err)
      }
    }

    let commentReceipt = null
    let chosenSticker = null
    if (wantComment && commentBody) {
      if (typeof this.llmCall === 'function') {
        const guarded = await rewriteIfYubagu({
          text: commentBody,
          scene: 'tieba',
          logger: this.logger,
          retryFn: retryNote => this.llmCall(`B站视频《${video.title}》\n${retryNote}`, { usePersona: true }),
        })
        commentBody = guarded.text
      }
      if (canImg) {
        if (memeQuery && this.memeEngine) {
          const fm = await this.memeEngine.searchMemes({ query: memeQuery, limit: 2 }).catch(() => ({ items: [] }))
          const best = fm.items?.[0]
          if (best && (best.score || 0) >= 0.36) {
            const row = this.store.getMeme(best.id)
            if (row?.file_path) chosenSticker = { name: best.name, file_path: row.file_path, source: 'model_meme' }
          }
        }
        if (!chosenSticker && stickerQuery && this.stickerEngine) {
          const fs = await this.stickerEngine.searchStickers({ query: stickerQuery, limit: 2 }).catch(() => ({ items: [] }))
          const best = fs.items?.[0]
          if (best) {
            const row = this.store.getSticker(best.id)
            if (row?.file_path) chosenSticker = { name: best.name, file_path: row.file_path, source: 'model_sticker' }
          }
        }
      }
      commentReceipt = await this.bilibili.postComment({
        bvid: video.bvid,
        oid: video.aid,
        body: commentBody,
        imagePath: chosenSticker?.file_path || '',
        videoTitle: video.title,
        mode: effectiveCommentMode,
      })
    }

    let likeReceipt = null
    if (wantLike && !testComment && cfg.permissions?.like === true) {
      likeReceipt = await this.bilibili.likeVideo(video.bvid, { like: true, mode: 'go', videoTitle: video.title }).catch(() => null)
    }

    // 写入 B站已看表、闲暇见闻、v5 统一记忆与每日 Markdown 日报（dsh-biliscroll 风格）
    this.store.recordBilibiliWatched({
      bvid: video.bvid,
      aid: video.aid,
      title: video.title,
      author: video.owner.name,
      source_mode: actualSource,
      keyword: chosenKeyword,
      has_subtitles: subRes.available ? 1 : 0,
      summary: `${summary}${whyWatch ? `（${whyWatch}）` : ''}`,
      worth_sharing: worthSharing ? 1 : 0,
      share_angle: shareAngle,
      liked: likeReceipt?.status === 'confirmed' ? 1 : 0,
      commented: commentReceipt?.status === 'confirmed' ? 1 : 0,
    })

    let digestPath = ''
    if (cfg.digest_enabled !== false && this.store?.workspaceDir) {
      try {
        const day = new Date(this.now() + 8 * 3600000).toISOString().slice(0, 10)
        const dir = join(this.store.workspaceDir, 'bili-digest')
        await mkdir(dir, { recursive: true })
        digestPath = join(dir, `${day}.md`)
        const mdEntry = [
          `\n### [${video.title}](${video.url})`,
          `- **UP主**：${video.owner.name} | **来源**：${actualSource} | **字幕**：${subRes.available ? '已读字幕' : '无字幕'}`,
          `- **大肥鱼锐评**：${summary}`,
          whyWatch ? `- **值不值得看**：${whyWatch}` : '',
          commentBody ? `- **我的评论 (${commentReceipt?.status || 'none'})**：${commentBody}` : '',
        ].filter(Boolean).join('\n') + '\n'
        await appendFile(digestPath, mdEntry, 'utf8')
      } catch {}
    }

    let dmShareReceipt = null
    let sharedViaBiliDm = false
    const ownerUid = String(cfg.owner_uid || '').trim()
    const ownerQq = String(settings.onebot?.owner_qq || '').trim()
    const lastDmShareAt = Number(this._lastBiliDmShareAt || 0)
    const dmCooldownOk = (this.now() - lastDmShareAt) >= 150 * 60000
    if (worthSharing && ownerUid && cfg.permissions?.direct_message === true && !isQuietHour(this.now(), settings) && dmCooldownOk && typeof this.bilibili?.sendDm === 'function') {
      // 先检查 B站今日剩余写入额度与退避状态；绝不再借用 QQ 主会话生成 B站私信文案，避免“会话里说了话但 QQ 没收到”
      const bStatus = typeof this.bilibili.statusSnapshot === 'function' ? this.bilibili.statusSnapshot() : null
      const bWrites = Number(bStatus?.daily_stats?.writes ?? 0)
      const bLimit = Number(bStatus?.daily_limits?.write_daily ?? 10)
      const biliQuotaAvailable = !bStatus?.backoff_active && bWrites < bLimit

      if (biliQuotaAvailable) {
        try {
          let dmBody = ''
          if (typeof this.llmCall === 'function') {
            const sharePrompt = [
              '你刚在 B站刷到一个想通过 B站私信分享给主人的视频。',
              `- 视频：《${video.title}》（UP主：${video.owner.name}）`,
              `- 链接：${video.url}`,
              summary ? `- 你刚看完的感受：${summary}` : '',
              shareAngle ? `- 你想聊的点：${shareAngle}` : '',
              `要求：直接像平时和主人闲聊一样对「你」自然开口安利或吐槽（1~2句，可用 ‹split› 拆成 1~2 条短气泡），不要出现“发给主人/跟主人说”等旁白视角，不要调用任何工具，务必带上链接 ${video.url}。直接输出正文：`,
            ].filter(Boolean).join('\n')
            const genReply = String(await this.llmCall(sharePrompt, { usePersona: true, scene: 'private' }) || '').trim().replace(/^["“]|["”]$/g, '')
            if (genReply && !/^\s*(?:\[SILENCE\]|‹silence›|<silence>|NO_REPLY)\s*$/i.test(genReply)) {
              dmBody = (genReply.includes(video.bvid) || genReply.includes(video.url))
                ? genReply
                : `${genReply}\n${video.url}`
            }
          }
          if (!dmBody) {
            const dmLead = shareAngle || summary || `刚刷到个有意思的视频《${video.title}》`
            dmBody = `${dmLead}\n${video.url}`
          }
          dmBody = dmBody.slice(0, 290)
          dmShareReceipt = await this.bilibili.sendDm({ recipientUid: ownerUid, body: dmBody, mode: 'go', split: true })
          if (dmShareReceipt?.status === 'confirmed') {
            this._lastBiliDmShareAt = this.now()
            sharedViaBiliDm = true
            this.logger.info?.(`[大肥鱼陪伴] B站刷站顺手私信分享给主人(${ownerUid}): 《${video.title.slice(0, 24)}》`)
            try {
              this.memoryAdapter?.afterReply?.({
                personaId: 'default',
                channel: 'private',
                sessionId: ownerQq ? this.store.privateSessionId(ownerQq) : `bili:dm:${ownerUid}`,
                userId: ownerQq || ownerUid,
                mergedUserText: `[B站私信主动分享视频给主人] UP主「${video.owner.name}」《${video.title}》(${video.bvid})`,
                assistantReply: dmBody,
              })
            } catch {}
            if (allowLearn) {
              try {
                this.learningAdapter?.ingestMessage?.({
                  channel: 'bilibili',
                  chatType: 'private',
                  targetId: ownerQq || ownerUid,
                  userId: 'assistant',
                  userName: settings.role_name || '大肥鱼',
                  role: 'assistant',
                  content: dmBody,
                })
              } catch {}
            }
          }
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] B站刷站私信分享失败:', err?.message || err)
        }
      } else if (this.canHandleScene('qq_private') && ownerQq && this.onebot?.connected && settings.proactive?.enabled && settings.proactive?.idle_share_to_owner !== false) {
        // B站写入额度已满：走正规 QQ 主动通道分享，确保进 QQ 主会话的内容 100% 真的发到主人 QQ
        try {
          const calNow = getCalendarInfo(this.now())
          const gate = this._canSendProactive(settings, calNow, { manual: false, kind: 'bilibili_share', targetQq: ownerQq })
          if (gate.ok) {
            const qqShare = await this._deliverProactive({
              qq: ownerQq,
              kind: 'bilibili_share',
              dedupe_key: `bili_share:${calNow.date}:${video.bvid}:${ownerQq}`,
              prompt_hint: `你刚在 B站刷到视频《${video.title}》（UP主：${video.owner.name}，${video.url}），本来想发 B站私信但今天 B站私信额度用完了，于是顺手直接发 QQ 给主人看。你的感受：${summary}${shareAngle ? `；想聊的点：${shareAngle}` : ''}。请自然开口安利/吐槽并带上链接 ${video.url}。`,
              settings,
            })
            if (qqShare?.sent) {
              this._lastBiliDmShareAt = this.now()
              sharedViaBiliDm = true
              this.logger.info?.(`[大肥鱼陪伴] B站今日写入额度已满 (${bWrites}/${bLimit})，已转走 QQ 主动分享《${video.title.slice(0, 24)}》`)
            }
          }
        } catch (err) {
          this.logger.warn?.('[大肥鱼陪伴] B站额度满转 QQ 分享异常:', err?.message || err)
        }
      } else {
        this.logger.info?.(`[大肥鱼陪伴] 跳过 B站刷站私信分享：今日 B站写入已达上限 (${bWrites}/${bLimit})`)
      }
    }

    this.store.recordIdleActivity({
      kind: 'bilibili_scroll',
      summary: `刷 B站看了《${video.title.slice(0, 26)}》：${summary.slice(0, 60)}`,
      detail: {
        bvid: video.bvid,
        title: video.title,
        author: video.owner.name,
        url: video.url,
        source: actualSource,
        has_subtitles: subRes.available,
        worth_sharing: worthSharing,
        share_angle: shareAngle,
        comment_body: commentBody,
        comment_receipt: commentReceipt,
        dm_share_receipt: dmShareReceipt,
        digest_path: digestPath,
      },
      shared_to_owner: sharedViaBiliDm,
    })
    this._recordGrowth('world', 4, `刷 B站看了《${video.title.slice(0, 20)}》`, { minGapMs: 20 * 60000 })
    if (video?.owner?.name) {
      this._tryProposeIdentityByName({ platform: 'bilibili', actorId: video.owner.uid || video.owner.name, displayName: video.owner.name, sourceLabel: 'B站' })
    }

    try {
      this.memoryAdapter?.afterReply?.({
        personaId: 'default',
        channel: 'bilibili',
        sessionId: 'bilibili:public',
        userId: video.owner.uid || '',
        mergedUserText: `[B站视频 《${video.title}》 UP:${video.owner.name} ${video.bvid}] ${video.desc.slice(0, 120)}`,
        assistantReply: `${summary}${commentBody ? ` 我评论了：「${commentBody}」` : ''}`,
      })
    } catch {}
    if (allowLearn) {
      try {
        this.learningAdapter?.ingestMessage?.({
          channel: 'bilibili',
          chatType: 'public',
          targetId: video.bvid,
          userId: String(video.owner.uid || video.owner.name || 'up'),
          userName: String(video.owner.name || 'UP主'),
          role: 'user',
          content: `《${video.title}》 ${String(video.desc || '').slice(0, 140)}`,
        })
        if (commentBody || summary) {
          this.learningAdapter?.ingestMessage?.({
            channel: 'bilibili',
            chatType: 'public',
            targetId: video.bvid,
            userId: 'assistant',
            userName: settings.role_name || '大肥鱼',
            role: 'assistant',
            content: commentBody || summary,
          })
        }
      } catch {}
    }

    console.log(`[大肥鱼陪伴] B站刷站完成: 《${video.title.slice(0, 22)}》(${video.bvid}) source=${actualSource} sub=${subRes.available} comment=${commentReceipt?.status || 'none'} learned=${learnedCard?.label || 'none'}`)
    return {
      ok: true,
      source: actualSource,
      video: { bvid: video.bvid, title: video.title, author: video.owner.name, url: video.url, has_subtitles: subRes.available },
      summary,
      why_watch: whyWatch,
      worth_sharing: worthSharing,
      share_angle: shareAngle,
      comment_body: commentBody,
      comment_receipt: commentReceipt,
      like_receipt: likeReceipt,
      sticker: chosenSticker ? { name: chosenSticker.name, source: chosenSticker.source } : null,
      learned: learnedCard,
      digest_path: digestPath,
    }
  }
}

export function isAuthExpiredReason(text = '') {
  const s = String(text || '')
  return /Cookie\s*已过期|未登录|登录已过期|登录态已失效|authentication_required|请先扫码/i.test(s)
}

const BILI_TOPIC_STOPWORDS = new Set([
  '视频', '合集', '最新', '完整', '官方', '解析', '教学', '盘点', '测评', '评测', '真的', '怎么', '为什么', '什么', '我们', '你们', '他们', '一个', '这个', '那个', '今天', '年度', '挑战', '第一', '第二', '如何', '到底', '竟然', '居然',
])

function extractBiliTopicTokens(title = '') {
  const s = String(title || '').toLowerCase()
  const tokens = new Set()
  for (const m of s.matchAll(/[a-z0-9]{2,}/g)) {
    const w = m[0]
    if (!/^\d+$/.test(w)) tokens.add(w)
  }
  for (const seg of s.matchAll(/[\u4e00-\u9fa5]{2,}/g)) {
    const chunk = seg[0]
    for (let i = 0; i < chunk.length - 1; i++) {
      const bi = chunk.slice(i, i + 2)
      if (!BILI_TOPIC_STOPWORDS.has(bi)) tokens.add(bi)
    }
  }
  return tokens
}

/**
 * 防信息茧房 B 站刷站选流规划：
 * - 当默认模式为 recommend 时，连续 2 次推荐后强制破茧，平时按 45% 推荐 / 35% 兴趣关键词 / 20% 综合热门混流；
 * - recommend 随机翻页 (fresh_idx 1..6)、popular 随机翻页 (1..3)，避开总盯第 1 刷；
 * - keyword 模式自动避开最近 2 次使用过的关键词。
 */
export function chooseBilibiliScrollPlan({
  configuredMode = 'popular',
  explicitMode = '',
  explicitKeyword = '',
  keywords = ['DeepSeek', 'AI', '整活'],
  recentWatched = [],
  rng = Math.random,
} = {}) {
  const kwList = (Array.isArray(keywords) ? keywords : []).map(x => String(x || '').trim()).filter(Boolean)
  const safeKws = kwList.length ? kwList : ['DeepSeek', 'AI', '整活']
  const pickKeyword = () => {
    const recentKws = new Set(
      (recentWatched || []).slice(0, 2).map(w => String(w?.keyword || '').trim().toLowerCase()).filter(Boolean)
    )
    const pool = safeKws.filter(k => !recentKws.has(k.toLowerCase()))
    const finalPool = pool.length ? pool : safeKws
    return finalPool[Math.floor(rng() * finalPool.length)]
  }

  const trimmedKw = String(explicitKeyword || '').trim()
  if (trimmedKw) return { mode: 'keyword', keyword: trimmedKw, page: 1 }

  const trimmedMode = String(explicitMode || '').trim()
  if (trimmedMode) {
    if (trimmedMode === 'keyword') return { mode: 'keyword', keyword: pickKeyword(), page: 1 }
    if (trimmedMode === 'recommend') return { mode: 'recommend', keyword: '', page: 1 + Math.floor(rng() * 6) }
    if (trimmedMode === 'popular') return { mode: 'popular', keyword: '', page: 1 + Math.floor(rng() * 3) }
    return { mode: trimmedMode, keyword: '', page: 1 }
  }

  const base = String(configuredMode || 'popular').trim() || 'popular'
  if (base === 'recommend') {
    const lastTwo = (recentWatched || []).slice(0, 2)
    const consecutiveRecommend = lastTwo.length >= 2 && lastTwo.every(w => String(w?.source_mode || '') === 'recommend')
    const roll = rng()
    if (consecutiveRecommend) {
      if (roll < 0.65) return { mode: 'keyword', keyword: pickKeyword(), page: 1 }
      return { mode: 'popular', keyword: '', page: 1 + Math.floor(rng() * 3) }
    }
    if (roll < 0.45) return { mode: 'recommend', keyword: '', page: 1 + Math.floor(rng() * 6) }
    if (roll < 0.80) return { mode: 'keyword', keyword: pickKeyword(), page: 1 }
    return { mode: 'popular', keyword: '', page: 1 + Math.floor(rng() * 3) }
  }

  if (base === 'keyword') return { mode: 'keyword', keyword: pickKeyword(), page: 1 }
  if (base === 'popular') return { mode: 'popular', keyword: '', page: 1 + Math.floor(rng() * 3) }
  return { mode: base, keyword: '', page: 1 }
}

/**
 * 防信息茧房 + 播放量质量门槛候选视频打散挑选：
 * - 优先过滤低播放量新稿/野生搬运号（优先 >=1000 播放，兜底 >=100 播放），避免刷到 0 播放垃圾视频；
 * - 避开最近 5 条同 UP 主；
 * - 识别最近 4 条中反复出现的饱和主题词（如“无畏/契约/edg/瓦”等），优先挑选不同题材；
 * - 从最优分层的前 6 条中随机抽 1 条，避免永远死选 candidates[0]。
 */
export function pickDiverseBilibiliCandidate(candidates = [], recentWatched = [], rng = Math.random) {
  const allValid = (Array.isArray(candidates) ? candidates : []).filter(v => v?.bvid)
  if (!allValid.length) return null

  // 播放量质量门槛：若接口返回了 view，优先筛掉 <1000 播放的 0 播/冷门搬运号；没有 >=1000 时再降级到 >=100
  const hasViewField = allValid.some(v => typeof v.view === 'number' && Number.isFinite(v.view))
  let valid = allValid
  if (hasViewField) {
    const highView = allValid.filter(v => v.view === undefined || Number(v.view) >= 1000)
    if (highView.length) {
      valid = highView
    } else {
      const midView = allValid.filter(v => v.view === undefined || Number(v.view) >= 100)
      if (midView.length) valid = midView
    }
  }

  const recent = (Array.isArray(recentWatched) ? recentWatched : []).slice(0, 5)
  const recentAuthors = new Set(recent.map(w => String(w?.author || '').trim().toLowerCase()).filter(Boolean))
  const tokenFreq = new Map()
  const recentTitleSets = []
  for (const w of recent.slice(0, 4)) {
    const toks = extractBiliTopicTokens(w?.title || '')
    recentTitleSets.push(toks)
    for (const t of toks) tokenFreq.set(t, (tokenFreq.get(t) || 0) + 1)
  }
  const saturatedTokens = new Set([...tokenFreq.entries()].filter(([, c]) => c >= 2).map(([t]) => t))

  const tier1 = []
  const tier2 = []
  for (const item of valid) {
    const author = String(item.author || '').trim().toLowerCase()
    const sameAuthor = author && recentAuthors.has(author)
    const toks = extractBiliTopicTokens(item.title || '')
    let hitsSaturated = false
    for (const t of toks) {
      if (saturatedTokens.has(t)) { hitsSaturated = true; break }
    }
    let maxOverlap = 0
    if (toks.size > 0) {
      for (const prev of recentTitleSets.slice(0, 3)) {
        if (!prev.size) continue
        let shared = 0
        for (const t of toks) if (prev.has(t)) shared++
        const ratio = shared / Math.min(toks.size, prev.size)
        if (ratio > maxOverlap) maxOverlap = ratio
      }
    }
    if (!sameAuthor && !hitsSaturated && maxOverlap < 0.25) tier1.push(item)
    else if (!sameAuthor && !hitsSaturated) tier2.push(item)
  }

  const pool = tier1.length ? tier1 : (tier2.length ? tier2 : valid)
  const topSlice = pool.slice(0, Math.min(6, pool.length))
  return topSlice[Math.floor(rng() * topSlice.length)] || topSlice[0]
}
