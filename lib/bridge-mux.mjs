/**
 * DSH 上下文多路复用器：
 * 允许多个角色卡运行时（如：QQ私聊用原版小鲸鱼、群聊/微信/贴吧/B站用邪恶电棍鱼）同时挂载在同一个 DSH Host 上，
 * 工具名与 systemPrompt section/context 只向真实 ctx 注册一次，执行时按 agent 会话归属精准分发到对应角色卡。
 */
export function createBridgeMultiplexer(realCtx) {
  const bridges = new Map() // profileId -> () => DshCompanionBridge
  const toolRegistry = new Map() // toolName -> { off, handlers: Map<profileId, { when, execute, def }> }
  const sectionRegistry = new Map() // sectionName -> { off, handlers: Map<profileId, fn> }
  const contextRegistry = new Map() // contextName -> { off, handlers: Map<profileId, fn> }

  const resolveOwnerProfileId = (agent) => {
    if (!agent) return null
    for (const [pid, getBridge] of bridges.entries()) {
      try {
        const b = getBridge?.()
        if (b && typeof b.isOurAgent === 'function' && b.isOurAgent(agent)) {
          return pid
        }
      } catch {}
    }
    return null
  }

  const pickToolHandler = (entry, agent) => {
    const pid = resolveOwnerProfileId(agent)
    if (pid && entry.handlers.has(pid)) return entry.handlers.get(pid)
    return null
  }

  function registerToolForProfile(profileId, def, opts = {}) {
    const name = String(def?.name || '').trim()
    if (!name || !realCtx?.tools?.register) return () => {}
    let entry = toolRegistry.get(name)
    if (!entry) {
      const handlers = new Map()
      entry = { off: null, handlers }
      toolRegistry.set(name, entry)
      entry.handlers.set(profileId, { when: opts.when, execute: def.execute, def })
      entry.off = realCtx.tools.register(
        {
          name,
          description: def.description,
          parameters: def.parameters,
          output: def.output,
          execute: async (args, exec) => {
            const h = pickToolHandler(entry, exec?.agent)
            if (!h?.execute) return { ok: false, error: '当前会话未绑定对应角色卡工具' }
            return await h.execute(args, exec)
          },
        },
        {
          when: (ctxObj = {}) => {
            const h = pickToolHandler(entry, ctxObj?.agent)
            if (!h) return false
            return typeof h.when === 'function' ? Boolean(h.when(ctxObj)) : true
          },
        },
      )
    } else {
      entry.handlers.set(profileId, { when: opts.when, execute: def.execute, def })
    }
    return () => {
      entry.handlers.delete(profileId)
      if (entry.handlers.size === 0) {
        toolRegistry.delete(name)
        try { if (typeof entry.off === 'function') entry.off() } catch {}
      }
    }
  }

  function registerPromptForProfile(kind, profileId, spec) {
    const regMap = kind === 'section' ? sectionRegistry : contextRegistry
    const realFn = kind === 'section' ? realCtx?.systemPrompt?.section : realCtx?.systemPrompt?.context
    const name = String(spec?.name || '').trim()
    if (!name || typeof realFn !== 'function') return () => {}
    let entry = regMap.get(name)
    if (!entry) {
      const handlers = new Map()
      entry = { off: null, handlers }
      regMap.set(name, entry)
      entry.handlers.set(profileId, spec.text)
      entry.off = realFn.call(realCtx.systemPrompt, {
        ...spec,
        text: (arg = {}) => {
          const pid = resolveOwnerProfileId(arg?.agent)
          if (!pid) return ''
          const fn = handlers.get(pid)
          if (typeof fn !== 'function') return ''
          return fn(arg) || ''
        },
      })
    } else {
      entry.handlers.set(profileId, spec.text)
    }
    return () => {
      entry.handlers.delete(profileId)
      if (entry.handlers.size === 0) {
        regMap.delete(name)
        try { if (typeof entry.off === 'function') entry.off() } catch {}
      }
    }
  }

  function forProfile(profileId, getBridge) {
    bridges.set(profileId, getBridge)
    const wrappedTools = realCtx?.tools
      ? new Proxy(realCtx.tools, {
          get(target, prop, receiver) {
            if (prop === 'register') {
              return (def, opts) => registerToolForProfile(profileId, def, opts)
            }
            const val = Reflect.get(target, prop, receiver)
            return typeof val === 'function' ? val.bind(target) : val
          },
        })
      : undefined
    const wrappedSystemPrompt = realCtx?.systemPrompt
      ? new Proxy(realCtx.systemPrompt, {
          get(target, prop, receiver) {
            if (prop === 'section') return spec => registerPromptForProfile('section', profileId, spec)
            if (prop === 'context') return spec => registerPromptForProfile('context', profileId, spec)
            const val = Reflect.get(target, prop, receiver)
            return typeof val === 'function' ? val.bind(target) : val
          },
        })
      : undefined

    const scopedCtx = new Proxy(realCtx, {
      get(target, prop, receiver) {
        if (prop === 'tools') return wrappedTools
        if (prop === 'systemPrompt') return wrappedSystemPrompt
        if (prop === 'get' && typeof target.get === 'function') {
          return key => {
            if (key === 'tools') return wrappedTools
            if (key === 'systemPrompt') return wrappedSystemPrompt
            return target.get(key)
          }
        }
        const val = Reflect.get(target, prop, receiver)
        return typeof val === 'function' ? val.bind(target) : val
      },
    })

    return {
      ctx: scopedCtx,
      detach() {
        bridges.delete(profileId)
        for (const map of [toolRegistry, sectionRegistry, contextRegistry]) {
          for (const [k, entry] of [...map.entries()]) {
            if (!entry.handlers.has(profileId)) continue
            entry.handlers.delete(profileId)
            if (entry.handlers.size === 0) {
              map.delete(k)
              try { if (typeof entry.off === 'function') entry.off() } catch {}
            }
          }
        }
      },
    }
  }

  function disposeAll() {
    bridges.clear()
    for (const entry of toolRegistry.values()) {
      try { if (typeof entry.off === 'function') entry.off() } catch {}
    }
    toolRegistry.clear()
    for (const entry of sectionRegistry.values()) {
      try { if (typeof entry.off === 'function') entry.off() } catch {}
    }
    sectionRegistry.clear()
    for (const entry of contextRegistry.values()) {
      try { if (typeof entry.off === 'function') entry.off() } catch {}
    }
    contextRegistry.clear()
  }

  return {
    forProfile,
    resolveOwnerProfileId,
    disposeAll,
    stats() {
      return {
        bridges: bridges.size,
        tools: toolRegistry.size,
        sections: sectionRegistry.size,
        contexts: contextRegistry.size,
      }
    },
  }
}
