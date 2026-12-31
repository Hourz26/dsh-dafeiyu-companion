import { randomUUID } from 'node:crypto'
import { VirtualDisplaySession, VDISPLAY_PRIORITY } from './phone-vdisplay.mjs'
import { createCheckoutConfirmGuard } from './group-vibe.mjs'
import { findElementAtPoint } from './phone-controller.mjs'
import { checkAppJail, createReflectorLoopGuard, detectTakeoverRequired, redactUiElementsPii } from './phone-safety.mjs'
import { resolveCloudServiceConfig } from './host-model-router.mjs'
import { assertSafeProviderUrl, readResponseTextLimited } from './shared/net-safe.mjs'

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim()
  if (!text) return null
  // 1. 优先解析最后一个 ```json ... ``` 代码块
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)]
  for (let i = fences.length - 1; i >= 0; i--) {
    const inner = String(fences[i][1] || '').trim()
    try {
      const obj = JSON.parse(inner)
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
    } catch {}
  }
  // 2. 尝试整段或首尾大括号
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start !== -1 && end > start) {
    try {
      const obj = JSON.parse(text.slice(start, end + 1))
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj
    } catch {}
  }
  // 3. 逐个扫描平衡大括号对象，从后往前找含 action 的有效 JSON
  const candidates = []
  let depth = 0
  let inStr = false
  let esc = false
  let objStart = -1
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') { inStr = true; continue }
    if (ch === '{') {
      if (depth === 0) objStart = i
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0 && objStart !== -1) {
        candidates.push(text.slice(objStart, i + 1))
        objStart = -1
      }
    }
  }
  for (let i = candidates.length - 1; i >= 0; i--) {
    try {
      const obj = JSON.parse(candidates[i])
      if (obj && typeof obj === 'object' && obj.action) return obj
    } catch {}
  }
  return null
}

async function defaultVisionLlmCall({ baseUrl, apiKey, model, messages, timeoutMs = 45000 }) {
  const safeBase = assertSafeProviderUrl(String(baseUrl || '').trim()).toString().replace(/\/+$/, '')
  const url = `${safeBase}/chat/completions`
  const headers = { 'content-type': 'application/json' }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      redirect: 'error',
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 1500,
        messages,
      }),
    })
    const text = await readResponseTextLimited(res, 2 * 1024 * 1024)
    if (!res.ok) throw new Error(`视觉模型请求失败 HTTP ${res.status}: ${text.slice(0, 240)}`)
    const data = JSON.parse(text)
    const content = data?.choices?.[0]?.message?.content
    if (Array.isArray(content)) {
      return content.map(p => (typeof p === 'string' ? p : p?.text || '')).join('')
    }
    return String(content || '')
  } finally {
    clearTimeout(timer)
  }
}

const SUBAGENT_SYSTEM_PROMPT = `你是一个在 Android 后台无头虚拟屏上替主人执行手机任务的专职视觉子 Agent。
每一轮你会收到：
1. 任务目标与之前已经执行过的步骤历史；
2. 当前虚拟屏的 720×1600 实时画面截图（坐标原点在左上角，x 范围 0~width，y 范围 0~height）；
3. 虚拟屏当前的界面元素列表（如有，给出 [序号] 文案 (x,y)）。

你必须严格输出一个纯 JSON 对象（不要输出多余解释），决定下一步唯一动作：
{
  "thought": "不超过40字的当前画面观察与下一步思路",
  "action": "open_app | tap | swipe | input_text | key | wait | finish | fail",
  "app": "open_app 时的应用名（如 QQ/B站/贴吧/设置/时钟）或包名",
  "element_index": 0,
  "x": 360,
  "y": 800,
  "direction": "up | down | left | right（swipe 时优先使用方向，或填 x/y/x2/y2）",
  "x2": 360,
  "y2": 300,
  "text": "input_text 时要输入的文字",
  "key": "key 时的按键：back | home | enter | delete | recents",
  "ms": 1500,
  "summary": "仅当 action 为 finish 或 fail 时填写：向主人清晰汇报任务结果或失败原因"
}

操作原则：
1. tap 时，如果界面元素列表里有精确匹配的目标，优先填 element_index；如果目标只在截图里可见（如封面图、图标、弹窗关闭叉），直接根据画面比例估算精确 (x, y) 像素坐标。
2. 需要输入文字前，先 tap 点中输入框聚焦，下一轮再 input_text（支持中文），必要时再 key="enter" 或点击搜索按钮。
3. 遇到开屏广告、弹窗更新、权限提示，先点跳过/关闭/取消。
4. 如果任务目标已经达成，或者已经获取到主人要看的信息，立刻返回 action="finish" 并在 summary 里写明完整结果，不要多余乱点。
5. 绝不执行支付、转账、卸载、清除数据或发敏感消息；如确实无法完成，返回 action="fail" 并说明原因。`

/**
 * 大肥鱼后台手机子 Agent（独立于主聊天会话，使用独立视觉模型 + 后台无头虚拟屏异步执行）。
 */
export class PhoneSubAgent {
  constructor({
    store,
    phoneController = null,
    vdisplayManager = null,
    memoryAdapter = null,
    logger = console,
    now = () => Date.now(),
    createSession = null,
    visionCall = defaultVisionLlmCall,
    onTaskComplete = null,
  } = {}) {
    this.store = store
    this.phoneController = phoneController
    this.checkoutGuard = createCheckoutConfirmGuard({ now })
    this.vdisplayManager = vdisplayManager
    this.memoryAdapter = memoryAdapter
    this.logger = logger
    this.now = now
    this.createSession = createSession
    this.visionCall = visionCall
    this.onTaskComplete = typeof onTaskComplete === 'function' ? onTaskComplete : null

    this.activeTask = null
    this.activeSession = null
    this.history = []
    this.latestFrame = null // { taskId, step, at, dataUrl, imageBase64, elements, width, height, elementsCount }
  }

  _phoneCfg() {
    return this.store?.getSettings?.()?.phone || {}
  }

  _visionCfg() {
    const settings = this.store?.getSettings?.() || {}
    const cloud = resolveCloudServiceConfig('vision', settings)
    if (cloud.mode === 'cloud' && cloud.baseUrl && cloud.model) {
      return { baseUrl: cloud.baseUrl, apiKey: cloud.apiKey, model: cloud.model }
    }
    const p = this._phoneCfg()
    const baseUrl = String(p.vision_api_base || 'http://127.0.0.1:3020/v1').trim().replace(/\/+$/, '')
    const apiKey = String(p.vision_api_key || '').trim()
    const model = String(p.vision_model || '').trim()
    return { baseUrl, apiKey, model }
  }

  getStatusSummary() {
    const p = this._phoneCfg()
    const v = this._visionCfg()
    return {
      enabled: p.enabled === true && p.subagent_enabled !== false,
      screen_off_mode: p.screen_off_mode !== false,
      display_size: `${p.display_width || 720}x${p.display_height || 1600}`,
      vision_configured: Boolean(v.baseUrl && v.model),
      vision_model: v.model || '',
      vdisplay: this.vdisplayManager ? this.vdisplayManager.getStatus() : null,
      active_task: this.activeTask ? this._publicTask(this.activeTask) : null,
      has_latest_frame: Boolean(this.latestFrame?.dataUrl),
      latest_frame_at: this.latestFrame?.at || 0,
      recent_tasks: this.history.slice(0, 10).map(t => this._publicTask(t)),
    }
  }

  getLatestFrame() {
    return this.latestFrame
  }

  _publicTask(t) {
    if (!t) return null
    return {
      id: t.id,
      goal: t.goal,
      app: t.app || '',
      priority: t.priority || 'owner',
      status: t.status,
      step: t.step,
      max_steps: t.maxSteps,
      display_id: t.displayId || 0,
      started_while_screen_off: Boolean(t.startedWhileScreenOff),
      physical_screen_off: Boolean(t.physicalScreenOff),
      summary: t.summary || '',
      error: t.error || '',
      started_at: t.startedAt,
      finished_at: t.finishedAt || 0,
      steps: (t.steps || []).slice(-12),
    }
  }

  startTask({ goal, app = '', maxSteps = null, requesterQq = '', sendFinalScreenshot = false, priority = 'owner' } = {}) {
    const p = this._phoneCfg()
    if (p.enabled !== true) {
      return { ok: false, reason: '手机操控功能未开启，请先在「小屋总览 → 手机操控」中打开开关' }
    }
    if (p.subagent_enabled === false) {
      return { ok: false, reason: '后台虚拟屏子 Agent 未开启' }
    }
    const cleanGoal = String(goal || '').trim()
    if (!cleanGoal) return { ok: false, reason: '请提供要交给后台子 Agent 的任务目标 (goal)' }

    const vision = this._visionCfg()
    if (!vision.baseUrl || !vision.model) {
      return { ok: false, reason: '尚未配置手机子 Agent 的独立视觉模型（请在「小屋总览 → 手机操控」填写视觉模型 Base URL 与 Model 名称）' }
    }

    const reqPrioKey = priority === 'proactive' ? 'proactive' : 'owner'
    const reqPrioNum = VDISPLAY_PRIORITY[reqPrioKey] ?? VDISPLAY_PRIORITY.owner

    if (this.activeTask && this.activeTask.status === 'running') {
      const curPrioNum = VDISPLAY_PRIORITY[this.activeTask.priority] ?? VDISPLAY_PRIORITY.owner
      if (reqPrioNum > curPrioNum) {
        // 高优先级主人任务抢占低优先级主动任务
        this.activeTask.cancelled = true
        this.activeTask.status = 'cancelled'
        this.activeTask.summary = '已让路给新的主人手机任务'
      } else {
        return {
          ok: false,
          reason: `当前已有后台手机任务正在执行（${this.activeTask.id}：${this.activeTask.goal}，第 ${this.activeTask.step}/${this.activeTask.maxSteps} 步），请等待完成或先取消`,
          active_task: this._publicTask(this.activeTask),
        }
      }
    }

    const capSteps = Math.max(3, Math.min(30, Number(maxSteps || p.max_steps || 12)))
    const timeoutMs = Math.max(30, Math.min(600, Number(p.task_timeout_sec || 180))) * 1000
    const task = {
      id: `ptask_${randomUUID().slice(0, 8)}`,
      goal: cleanGoal,
      app: String(app || '').trim(),
      priority: reqPrioKey,
      requesterQq: String(requesterQq || '').trim(),
      sendFinalScreenshot: sendFinalScreenshot === true,
      status: 'running',
      cancelled: false,
      step: 0,
      maxSteps: capSteps,
      timeoutMs,
      displayId: 0,
      startedWhileScreenOff: false,
      physicalScreenOff: false,
      steps: [],
      summary: '',
      error: '',
      finalImageBase64: '',
      startedAt: this.now(),
      finishedAt: 0,
    }
    this.activeTask = task

    // 后台异步启动，不阻塞主对话
    this._runTask(task).catch(err => {
      this.logger.warn?.('[大肥鱼手机子Agent] 后台任务未捕获异常:', err?.message || err)
    })

    return {
      ok: true,
      task_id: task.id,
      status: 'running',
      priority: task.priority,
      goal: task.goal,
      app: task.app,
      max_steps: task.maxSteps,
      vision_model: vision.model,
      screen_off_mode: p.screen_off_mode !== false,
      message: `已派发后台虚拟屏手机任务 (${task.id})，完成后会自动汇报结果`,
    }
  }

  getTaskStatus(taskId = '') {
    if (taskId) {
      if (this.activeTask?.id === taskId) return { ok: true, task: this._publicTask(this.activeTask) }
      const hit = this.history.find(t => t.id === taskId)
      if (hit) return { ok: true, task: this._publicTask(hit) }
      return { ok: false, reason: `未找到任务 ${taskId}` }
    }
    return { ok: true, ...this.getStatusSummary() }
  }

  async cancelTask(taskId = '') {
    if (!this.activeTask || this.activeTask.status !== 'running') {
      return { ok: false, reason: '当前没有正在运行的后台手机任务' }
    }
    if (taskId && this.activeTask.id !== taskId) {
      return { ok: false, reason: `当前运行中的任务是 ${this.activeTask.id}，并非 ${taskId}` }
    }
    this.activeTask.cancelled = true
    this.activeTask.status = 'cancelled'
    this.activeTask.summary = '任务已被主人手动取消'
    if (this.vdisplayManager) {
      await this.vdisplayManager.release(this.activeTask.id, { forceClose: true }).catch(() => {})
    } else {
      try { await this.activeSession?.close?.() } catch {}
    }
    return { ok: true, task_id: this.activeTask.id, status: 'cancelled' }
  }

  async _runTask(task) {
    const p = this._phoneCfg()
    const vision = this._visionCfg()
    const width = Math.max(360, Math.min(1440, Number(p.display_width || 720)))
    const height = Math.max(640, Math.min(3200, Number(p.display_height || 1600)))
    const density = Math.max(160, Math.min(560, Number(p.display_density || 320)))
    const screenOffMode = p.screen_off_mode !== false

    let session = null
    let usingManager = false

    try {
      let created
      if (this.vdisplayManager) {
        const lease = await this.vdisplayManager.acquire({
          ownerId: task.id,
          kind: task.priority === 'proactive' ? 'proactive' : 'owner',
          priority: VDISPLAY_PRIORITY[task.priority] ?? VDISPLAY_PRIORITY.owner,
          onPreempt: async () => {
            task.cancelled = true
            task.status = 'cancelled'
            task.summary = '已被更高优先级的手机操作抢占'
          },
          displayOpts: { width, height, density, name: 'dafeiyu-bg', screenOffMode },
        })
        if (!lease.ok) throw new Error(lease.reason || '后台虚拟屏正忙')
        session = lease.session
        created = lease.created
        usingManager = true
      } else {
        session = typeof this.createSession === 'function'
          ? this.createSession({ adbPath: p.adb_path || 'adb', serial: p.serial || '172.28.0.1:5555' })
          : new VirtualDisplaySession({ adbPath: p.adb_path || 'adb', serial: p.serial || '172.28.0.1:5555', logger: this.logger })
        created = await session.open({ width, height, density, name: 'dafeiyu-bg', screenOffMode })
      }
      this.activeSession = session

      task.displayId = Number(created.displayId || 0)
      task.startedWhileScreenOff = Boolean(created.startedWhileScreenOff)
      task.physicalScreenOff = Boolean(created.physicalScreenOff)

      const launchableApps = (await session.listLaunchableApps?.().catch(() => [])) || []
      const launchableText = launchableApps.length
        ? launchableApps.map(a => a.package).slice(0, 40).join(', ')
        : ''

    const mergedAllow = [...(p.allowed_packages || []), ...(p.app_jail_allowlist || [])]
    const mergedDeny = [...(p.blocked_packages || []), ...(p.app_jail_denylist || [])]
    if (task.app) {
        const resolvedInitPkg = typeof session.resolvePackageName === 'function'
          ? await session.resolvePackageName(task.app).catch(() => task.app)
          : task.app
        const jailRaw = checkAppJail(task.app, { allowlist: mergedAllow, denylist: mergedDeny })
        if (!jailRaw.ok) throw new Error(jailRaw.reason)
        const jailResolved = checkAppJail(resolvedInitPkg, { allowlist: mergedAllow, denylist: mergedDeny })
        if (!jailResolved.ok) throw new Error(jailResolved.reason)
        const safeRaw = this.phoneController?._checkSafety?.({ pkg: task.app })
        if (safeRaw && !safeRaw.ok) throw new Error(safeRaw.reason)
        const safeResolved = this.phoneController?._checkSafety?.({ pkg: resolvedInitPkg })
        if (safeResolved && !safeResolved.ok) throw new Error(safeResolved.reason)
        try {
          const launched = await session.launchApp(task.app)
          task.steps.push({ step: 0, action: 'open_app', detail: `${task.app} (${launched.package})`, at: this.now() })
          await this._sleep(2000)
        } catch (err) {
          task.steps.push({
            step: 0,
            action: 'open_app_failed',
            detail: `初始启动「${task.app}」失败（${String(err?.message || err).slice(0, 120)}），请从本机可启动应用列表中选择正确包名再 open_app`,
            at: this.now(),
          })
        }
      }

      const deadline = task.startedAt + task.timeoutMs
      const reflector = createReflectorLoopGuard({ warnAt: 2, abortAt: 4 })
      let phoneExpHint = ''
      let usedExpIds = []
      try {
        const expHits = this.memoryAdapter?.recallExperiences?.({
          domain: 'phone',
          query: `${task.app} ${task.goal}`.trim(),
          limit: 2,
        }) || []
        if (expHits.length) {
          usedExpIds = expHits.map(e => e.id).filter(Boolean)
          phoneExpHint = `【历史手机避坑经验】\n${expHits.map(e => `- ${e.lesson}`).join('\n')}`
        }
      } catch {}
      while (!task.cancelled && task.step < task.maxSteps) {
        if (this.now() > deadline) {
          task.status = 'failed'
          task.error = `后台手机任务超时（超过 ${Math.round(task.timeoutMs / 1000)} 秒）`
          task.summary = task.error
          break
        }
        task.step += 1

        const cap = await session.capture({ quality: 75, includeUi: true, maxElements: 40 })
        if (!cap?.ok) throw new Error(cap?.error || '虚拟屏截帧失败')

        if (cap.imageBase64) {
          task.finalImageBase64 = cap.imageBase64
          const els = Array.isArray(cap.elements) ? cap.elements : []
          this.latestFrame = {
            taskId: task.id,
            step: task.step,
            at: this.now(),
            dataUrl: `data:image/jpeg;base64,${cap.imageBase64}`,
            imageBase64: cap.imageBase64,
            elements: els,
            width: cap.width || width,
            height: cap.height || height,
            elementsCount: els.length,
          }
          this.vdisplayManager?.recordFrame({
            source: `subagent:${task.id}`,
            displayId: task.displayId,
            width: cap.width || width,
            height: cap.height || height,
            imageBase64: cap.imageBase64,
            elements: els,
            at: this.now(),
          })
        }

        if (task.cancelled) break

        const rawElements = Array.isArray(cap.elements) ? cap.elements : []
        // 每步均校验前台包名是否越界进入 App-Jail 禁止应用（防点击跳转/深链绕过）
        const fgPkg = String(cap.packageName || rawElements.find(e => e?.packageName)?.packageName || '').trim()
        if (fgPkg) {
          const fgJail = checkAppJail(fgPkg, { allowlist: mergedAllow, denylist: mergedDeny })
          if (!fgJail.ok) {
            task.status = 'failed'
            task.error = `前台已跳转至受限应用：${fgJail.reason}`
            task.summary = task.error
            task.steps.push({ step: task.step, action: 'app_jail_abort', detail: task.error, at: this.now() })
            break
          }
        }
        // Takeover 人工接管闸门：命中验证码/短信校验/生物识别/支付密码时立刻暂停交由主人操作
        if (p.takeover_guard_enabled !== false) {
          const takeover = detectTakeoverRequired(rawElements)
          if (takeover.required) {
            task.status = 'takeover_required'
            task.error = takeover.reason
            task.summary = takeover.reason
            task.steps.push({ step: task.step, action: 'takeover_required', detail: takeover.reason, at: this.now() })
            break
          }
        }

        // Reflector 死循环检查：若连续 4 帧界面完全未变且有有效 UI 树则提前止损
        const screenObs = rawElements.length ? reflector.observeScreen(rawElements) : { shouldAbort: false, hint: '' }
        if (screenObs.shouldAbort) {
          task.status = 'failed'
          task.error = '画面连续多步无变化，触发防死循环 Reflector 自动中止'
          task.summary = task.error
          task.steps.push({ step: task.step, action: 'loop_abort', detail: task.error, at: this.now() })
          break
        }

        // 模型外 PII 脱敏：身份证/银行卡/手机号/验证码/密码框绝不裸发给外部视觉模型
        const elements = p.pii_redaction_enabled !== false ? redactUiElementsPii(rawElements) : rawElements
        const elementsText = elements.length
          ? elements.map(e => `[${e.index}] ${e.label} (${e.x},${e.y})${e.editable ? ' [可输入]' : ''}`).join('\n')
          : '（本页无无障碍节点树，请直接根据截图坐标操作）'

        const historyText = task.steps.length
          ? task.steps.slice(-8).map(s => `第${s.step}步 ${s.action}: ${s.detail}${s.thought ? `（${s.thought}）` : ''}`).join('\n')
          : '（尚无历史步骤）'

        const userPrompt = [
          `【任务目标】${task.goal}`,
          `【当前进度】第 ${task.step} / ${task.maxSteps} 步｜虚拟屏分辨率 ${cap.width || width}×${cap.height || height}`,
          phoneExpHint || '',
          screenObs.hint || '',
          launchableText ? `【本机可启动应用包名（open_app 请优先从这里选）】${launchableText}` : '',
          `【已执行步骤】\n${historyText}`,
          `【当前虚拟屏元素列表】\n${elementsText}`,
          `请观察当前画面截图并输出下一步纯 JSON 动作。`,
        ].filter(Boolean).join('\n\n')

        const userContent = cap.imageBase64
          ? [
              { type: 'text', text: userPrompt },
              { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${cap.imageBase64}` } },
            ]
          : userPrompt

        const rawDecision = await this.visionCall({
          baseUrl: vision.baseUrl,
          apiKey: vision.apiKey,
          model: vision.model,
          messages: [
            { role: 'system', content: SUBAGENT_SYSTEM_PROMPT },
            { role: 'user', content: userContent },
          ],
          timeoutMs: 45000,
        })

        if (task.cancelled) break

        const decision = extractJsonObject(rawDecision)
        if (!decision || !decision.action) {
          const preview = String(rawDecision || '').replace(/\s+/g, ' ').trim().slice(0, 140)
          task.steps.push({ step: task.step, action: 'parse_retry', detail: `视觉模型未返回有效 JSON${preview ? `（输出：${preview}）` : ''}，等待重试`, at: this.now() })
          await this._sleep(1000)
          continue
        }

        const act = String(decision.action || '').trim().toLowerCase()
        const thought = String(decision.thought || '').slice(0, 80)

        if (act === 'finish') {
          task.status = 'completed'
          task.summary = String(decision.summary || thought || '已完成手机任务').trim()
          task.steps.push({ step: task.step, action: 'finish', thought, detail: task.summary, at: this.now() })
          break
        }
        if (act === 'fail') {
          task.status = 'failed'
          task.error = String(decision.summary || thought || '子 Agent 判定无法完成任务').trim()
          task.summary = task.error
          task.steps.push({ step: task.step, action: 'fail', thought, detail: task.error, at: this.now() })
          break
        }

        const actObs = reflector.observeAction(decision)
        if (actObs.shouldAbort) {
          task.status = 'failed'
          task.error = `连续重复同一无效动作（${act}），触发 Reflector 止损中止`
          task.summary = task.error
          task.steps.push({ step: task.step, action: 'loop_abort', thought, detail: task.error, at: this.now() })
          break
        }

        const stepDetail = await this._executeDecision(session, decision, rawElements, cap.width || width, cap.height || height)
        task.steps.push({ step: task.step, action: act, thought, detail: stepDetail, at: this.now() })
        await this._sleep(act === 'open_app' ? 2200 : act === 'wait' ? Math.max(500, Math.min(5000, Number(decision.ms || 1500))) : 1100)
      }

      if (!task.cancelled && task.status === 'running') {
        task.status = 'incomplete'
        task.summary = `已执行完最大步数 (${task.maxSteps} 步) 但尚未收到明确完成信号，最后一步：${task.steps[task.steps.length - 1]?.detail || '观察屏幕'}`
      }
      if (usedExpIds.length && this.memoryAdapter?.recordExperienceOutcome && !task.cancelled) {
        const succeeded = task.status === 'completed'
        for (const eid of usedExpIds) {
          try { this.memoryAdapter.recordExperienceOutcome(eid, { success: succeeded }) } catch {}
        }
      }
    } catch (err) {
      if (!task.cancelled) {
        task.status = 'failed'
        task.error = String(err?.message || err)
        task.summary = `后台手机任务出错：${task.error}`
      }
    } finally {
      if (usingManager && this.vdisplayManager) {
        try { await this.vdisplayManager.release(task.id, { forceClose: true }) } catch {}
      } else if (session) {
        try { await session.close() } catch {}
      }
      if (this.activeSession === session) this.activeSession = null
      task.finishedAt = this.now()
      this.history.unshift(task)
      if (this.history.length > 20) this.history.length = 20
      if (this.activeTask === task) this.activeTask = null

      if (this.onTaskComplete && this._phoneCfg().notify_on_complete !== false && !task.cancelled) {
        try { await this.onTaskComplete(task) } catch (err) {
          this.logger.warn?.('[大肥鱼手机子Agent] 完成通知发送失败:', err?.message || err)
        }
      }
      // 自动沉淀可复用的手机操作经验（通过 memoryPromotionSafetyGate 过滤）
      if (this.memoryAdapter?.recordExperience && !task.cancelled && task.status === 'completed' && task.step >= 2 && task.summary) {
        try {
          const cue = (task.app || task.goal || '').slice(0, 40)
          const keySteps = (task.steps || []).filter(s => s.action && s.action !== 'wait').slice(-3).map(s => s.detail).join(' → ')
          const lesson = `执行「${cue}」时有效路径：${keySteps || task.summary}`.slice(0, 160)
          this.memoryAdapter.recordExperience({ domain: 'phone', triggerCue: cue, lesson })
        } catch {}
      }
    }
  }

  async _executeDecision(session, decision, elements, width, height) {
    const gateEnabled = this.store?.getSettings?.()?.phone?.action_gate_enabled !== false
    const act = String(decision.action || '').trim().toLowerCase()
    if (act === 'open_app') {
      const app = String(decision.app || '').trim()
      if (!app) return '缺少 app 名称，跳过'
      const resolvedPkg = typeof session.resolvePackageName === 'function'
        ? await session.resolvePackageName(app).catch(() => app)
        : app
      const pCfg = this._phoneCfg()
      const mergedAllow = [...(pCfg.allowed_packages || []), ...(pCfg.app_jail_allowlist || [])]
      const mergedDeny = [...(pCfg.blocked_packages || []), ...(pCfg.app_jail_denylist || [])]
      const jailRaw = checkAppJail(app, { allowlist: mergedAllow, denylist: mergedDeny })
      if (!jailRaw.ok) throw new Error(jailRaw.reason)
      const jailResolved = checkAppJail(resolvedPkg, { allowlist: mergedAllow, denylist: mergedDeny })
      if (!jailResolved.ok) throw new Error(jailResolved.reason)
      const safeRaw = this.phoneController?._checkSafety?.({ pkg: app })
      if (safeRaw && !safeRaw.ok) throw new Error(safeRaw.reason)
      const safeResolved = this.phoneController?._checkSafety?.({ pkg: resolvedPkg })
      if (safeResolved && !safeResolved.ok) throw new Error(safeResolved.reason)
      if (gateEnabled && this.phoneController?.actionGate) {
        const gate = await this.phoneController.actionGate.evaluate({
          domain: 'phone',
          action: 'subagent_open_app',
          scope: { source: 'phone_subagent', app, package: resolvedPkg },
          parameters: { app, package: resolvedPkg },
          level: 2,
          description: `后台手机子Agent打开应用 ${app} (${resolvedPkg})`,
        })
        if (!gate.allow) throw new Error(gate.reason || '动作闸门拦截')
      }
      try {
        const res = await session.launchApp(app)
        return `打开 ${app} (${res.package})`
      } catch (err) {
        return `打开 ${app} 失败：${String(err?.message || err).slice(0, 140)}（请换用本机可启动列表里的准确包名）`
      }
    }
    if (act === 'tap') {
      let tx = Number(decision.x)
      let ty = Number(decision.y)
      let label = ''
      if (decision.element_index !== undefined && decision.element_index !== null && Number(decision.element_index) > 0) {
        const hit = elements.find(e => e.index === Number(decision.element_index))
        if (hit) {
          tx = hit.x
          ty = hit.y
          label = hit.label
        }
      }
      if (!Number.isFinite(tx) || !Number.isFinite(ty)) return '坐标无效，跳过点击'
      // 纯坐标点击反查附近 UI 元素文案，防止坐标点击绕过支付/高危确认闸门
      if (!label && Array.isArray(elements) && elements.length) {
        const best = findElementAtPoint(elements, tx, ty, 90)
        if (best?.label) label = best.label
      }
      // P75：支付/结账/转账/卸载等一级高危点击优先走主人 10 位哈希确认码二次确认；批准后可放行
      let checkoutApproved = false
      if (gateEnabled && label && this.checkoutGuard?.isHighRisk(label)) {
        const requesterQq = this.activeTask?.requesterQq || ''
        const approved = this.checkoutGuard.consumeApproval({ label, requesterQq })
        if (!approved.approved) {
          const ch = this.checkoutGuard.createChallenge({
            taskId: this.activeTask?.id || '',
            action: 'tap',
            label,
            requesterQq,
          })
          throw new Error(`触发高危支付/敏感操作确认闸门：即将点击「${label}」，已暂停执行。如需继续请私聊发送「确认操作 ${ch.code}」（5分钟内有效），或发送「取消操作 ${ch.code}」中止。`)
        }
        checkoutApproved = true
      }
      if (!checkoutApproved) {
        const safe = this.phoneController?._checkSafety?.({ label })
        if (safe && !safe.ok) throw new Error(safe.reason)
      }
      if (gateEnabled && this.phoneController?.actionGate) {
        const gate = await this.phoneController.actionGate.evaluate({
          domain: 'phone',
          action: 'subagent_tap',
          scope: { source: 'phone_subagent', label: label || '' },
          parameters: { label: label || '', x: Math.round(tx), y: Math.round(ty) },
          level: /(?:支付|付款|下单|转账|提交订单|确认支付|卸载|删除|注销|格式化)/.test(label) ? 1 : 2,
          description: label ? `后台手机子Agent点击「${label}」` : `后台手机子Agent点击(${Math.round(tx)},${Math.round(ty)})`,
        })
        if (!gate.allow) throw new Error(gate.reason || '动作闸门拦截')
      }
      await session.tap(tx, ty)
      return label ? `点击「${label}」(${Math.round(tx)},${Math.round(ty)})` : `点击 (${Math.round(tx)},${Math.round(ty)})`
    }
    if (act === 'swipe') {
      const dir = String(decision.direction || '').trim().toLowerCase()
      let x1 = Number(decision.x), y1 = Number(decision.y), x2 = Number(decision.x2), y2 = Number(decision.y2)
      if (dir === 'up') { x1 = width * 0.5; y1 = height * 0.74; x2 = width * 0.5; y2 = height * 0.26 }
      else if (dir === 'down') { x1 = width * 0.5; y1 = height * 0.26; x2 = width * 0.5; y2 = height * 0.74 }
      else if (dir === 'left') { x1 = width * 0.82; y1 = height * 0.5; x2 = width * 0.18; y2 = height * 0.5 }
      else if (dir === 'right') { x1 = width * 0.18; y1 = height * 0.5; x2 = width * 0.82; y2 = height * 0.5 }
      if (![x1, y1, x2, y2].every(Number.isFinite)) return '滑动参数不完整，跳过'
      if (gateEnabled && this.phoneController?.actionGate) {
        const gate = await this.phoneController.actionGate.evaluate({
          domain: 'phone',
          action: 'subagent_swipe',
          scope: { source: 'phone_subagent', direction: dir || 'custom' },
          parameters: { direction: dir || 'custom' },
          level: 2,
          description: `后台手机子Agent滑动 ${dir || 'custom'}`,
        })
        if (!gate.allow) throw new Error(gate.reason || '动作闸门拦截')
      }
      await session.swipe(x1, y1, x2, y2, Number(decision.duration_ms || 320))
      return dir ? `滑动 ${dir}` : `滑动 (${Math.round(x1)},${Math.round(y1)})→(${Math.round(x2)},${Math.round(y2)})`
    }
    if (act === 'input_text') {
      const txt = String(decision.text || '').trim()
      if (!txt) return '空文本，跳过输入'
      if (gateEnabled && this.phoneController?.actionGate) {
        const gate = await this.phoneController.actionGate.evaluate({
          domain: 'phone',
          action: 'subagent_input_text',
          scope: { source: 'phone_subagent' },
          parameters: { length: txt.length },
          level: 1,
          description: `后台手机子Agent输入文本(${txt.length}字)`,
        })
        if (!gate.allow) throw new Error(gate.reason || '动作闸门拦截')
      }
      const res = await session.inputText(txt)
      return `输入「${txt.slice(0, 30)}」(${res?.method || 'ok'})`
    }
    if (act === 'key') {
      const k = String(decision.key || 'back').trim().toLowerCase()
      if (gateEnabled && this.phoneController?.actionGate) {
        const gate = await this.phoneController.actionGate.evaluate({
          domain: 'phone',
          action: 'subagent_key',
          scope: { source: 'phone_subagent', key: k },
          parameters: { key: k },
          level: 2,
          description: `后台手机子Agent按键 ${k}`,
        })
        if (!gate.allow) throw new Error(gate.reason || '动作闸门拦截')
      }
      await session.key(k)
      return `按键 ${k}`
    }
    if (act === 'wait') {
      return `等待 ${Math.max(500, Math.min(5000, Number(decision.ms || 1500)))}ms`
    }
    return `忽略未知动作 ${act}`
  }

  _sleep(ms) {
    return new Promise(r => setTimeout(r, ms))
  }

  async dispose() {
    if (this.activeTask && this.activeTask.status === 'running') {
      await this.cancelTask(this.activeTask.id).catch(() => {})
    }
    await this.activeSession?.close?.().catch(() => {})
  }
}
