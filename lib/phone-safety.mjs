/**
 * 具身手机安全沙箱与防循环反思器（借鉴 DroidCage / Open-AutoGLM / MobileAgent Reflector）
 * ============================================================================
 * 1. 模型外 App-Jail：在 LLM 之外强制拦截银行/支付/数字钱包/系统安装器等敏感应用
 * 2. UI 文本 PII 脱敏：发给外部视觉模型前，自动遮蔽身份证、银行卡、手机号、短信验证码与密码框
 * 3. Takeover 人工接管检测：命中图形/滑块验证码、人脸/指纹/支付密码/短信登录时立即暂停请主人接管
 * 4. Reflector 防死循环守护：连续相同动作或相同界面哈希达到阈值时先反思纠偏、再硬停省 Token
 */

import crypto from 'node:crypto'

const DEFAULT_DENY_APP_PATTERNS = [
  /alipay|支付宝/i,
  /unionpay|云闪付|tenpay|paypal/i,
  /icbc|chinamworld|cmbchina|cmb\.pb|bankcomm|abchina|bankabc|boc\.|psbc|citic|spdb|cebbank|cgbchina|pingan.*bank|网银|银行/i,
  /wallet|metamask|okx|binance|coinbase|trustwallet|数字人民币|ecny/i,
  /packageinstaller|uninstall|deviceadmin|biometric|keychain|magisk|kernelsu|termux|com\.android\.mms|com\.android\.vending|com\.android\.settings/i,
]

const TAKEOVER_RULES = [
  { kind: 'captcha', re: /(?:拖动滑块|滑动验证|拼图验证|安全验证|图形验证码|点击图中|人机验证|verify you are human|captcha|turnstile|recaptcha)/i, label: '图形/滑块安全验证' },
  { kind: 'sms_otp', re: /(?:输入短信验证码|获取验证码|动态口令|6位验证码|短信校验码)/i, label: '短信验证码登录/校验' },
  { kind: 'biometric_or_pay_pwd', re: /(?:输入支付密码|指纹支付|面容支付|人脸识别验证|刷脸验证|确认付款密码|免密支付授权)/i, label: '生物识别或支付密码验证' },
  { kind: 'oauth_login', re: /(?:一键授权登录|同意并授权登录|扫码登录确认)/i, label: '敏感账号授权登录' },
]

/**
 * 1. 模型外 App-Jail 强校验
 *    - 若配置了非空 allowlist：严格精确匹配白名单，未命中直接拒绝（防子串绕过或透传落空）
 *    - 再校验自定义 denylist 与内置金融/支付/系统敏感黑名单
 */
export function checkAppJail(appOrPkg = '', { allowlist = [], denylist = [] } = {}) {
  const raw = String(appOrPkg || '').trim()
  if (!raw) return { ok: true, reason: 'empty' }
  const low = raw.split('/')[0].trim().toLowerCase()

  const allow = (allowlist || []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
  if (allow.length) {
    if (allow.includes(low)) {
      return { ok: true, reason: 'explicitly_allowlisted' }
    }
    return { ok: false, code: 'app_jail.not_in_allowlist', reason: `应用「${raw}」不在 App-Jail 允许白名单内` }
  }

  for (const custom of denylist || []) {
    const c = String(custom || '').trim().toLowerCase()
    if (c && (low === c || low.includes(c))) {
      return { ok: false, code: 'app_jail.custom_deny', reason: `应用「${raw}」已被 App-Jail 黑名单拦截` }
    }
  }

  for (const re of DEFAULT_DENY_APP_PATTERNS) {
    if (re.test(raw)) {
      return { ok: false, code: 'app_jail.sensitive_app', reason: `应用「${raw}」属于金融/支付/系统敏感应用，已由模型外 App-Jail 拦截` }
    }
  }

  return { ok: true, reason: 'ok' }
}

/**
 * 2. 发给 VLM 前的 UI 元素文本 PII 脱敏
 */
export function redactPiiText(text = '') {
  let s = String(text || '')
  if (!s) return ''
  // 18位身份证号
  s = s.replace(/\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g, '[身份证已遮蔽]')
  // 16~19位银行卡号
  s = s.replace(/\b(?:\d[ -]?){16,19}\b/g, (m) => (m.replace(/\D/g, '').length >= 16 ? '[卡号已遮蔽]' : m))
  // 11位中国大陆手机号
  s = s.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号已遮蔽]')
  // 验证码数字（支持“验证码 123456”和“123456 是您的验证码”两种语序）
  s = s.replace(/((?:验证码|校验码|动态码|OTP|code)[^0-9]{0,8})(\d{4,8})/gi, '$1[验证码已遮蔽]')
  s = s.replace(/(?<!\d)(\d{4,8})(\s*(?:是|为)?(?:您的|你的)?(?:短信|登录|安全)?(?:验证码|校验码|动态码|OTP))/gi, '[验证码已遮蔽]$2')
  return s
}

export function redactUiElementsPii(elements = []) {
  return (elements || []).map((el) => {
    if (!el || typeof el !== 'object') return el
    const rawLabel = String(el.label || '')
    const isPassword = Boolean(el.password) || /(?:密码|password|pin码)/i.test(String(el.resourceId || ''))
    const safeLabel = isPassword ? '[密码框已遮蔽]' : redactPiiText(rawLabel)
    return { ...el, label: safeLabel }
  })
}

/**
 * 3. Takeover 人工接管检测（验证码 / 短信校验 / 人脸指纹 / 支付密码）
 */
export function detectTakeoverRequired(elements = []) {
  const joined = (elements || [])
    .map((e) => String(e?.label || '').trim())
    .filter(Boolean)
    .join(' | ')
  if (!joined) return { required: false, kind: '', reason: '' }
  for (const rule of TAKEOVER_RULES) {
    const m = rule.re.exec(joined)
    if (m) {
      return {
        required: true,
        kind: rule.kind,
        matched: m[0],
        reason: `当前页面出现「${rule.label}」（命中：${m[0]}），已自动暂停并请主人人工接管`,
      }
    }
  }
  return { required: false, kind: '', reason: '' }
}

/**
 * 4. MobileAgent Reflector 风格死循环检测器
 */
export function createReflectorLoopGuard({ warnAt = 2, abortAt = 3 } = {}) {
  const screenHashes = []
  const actionSigs = []

  function hashScreen(elements = []) {
    const sig = (elements || [])
      .slice(0, 20)
      .map((e) => `${e.label || ''}@${Math.round((e.x || 0) / 20)},${Math.round((e.y || 0) / 20)}`)
      .join('|')
    return crypto.createHash('sha1').update(sig).digest('hex').slice(0, 12)
  }

  return {
    observeScreen(elements = []) {
      const h = hashScreen(elements)
      screenHashes.push(h)
      let sameCount = 1
      for (let i = screenHashes.length - 2; i >= 0; i -= 1) {
        if (screenHashes[i] === h) sameCount += 1
        else break
      }
      return {
        hash: h,
        sameCount,
        shouldReflect: sameCount >= warnAt && sameCount < abortAt,
        shouldAbort: sameCount >= abortAt,
        hint: sameCount >= warnAt
          ? `【反思提醒】画面已连续 ${sameCount} 步几乎无变化，请勿重复无效点击，尝试返回/滑动/换元素或直接 fail 汇报。`
          : '',
      }
    },

    observeAction(decision = {}) {
      const textSig = String(decision.text || '').trim().slice(0, 24)
      const sig = `${decision.action || ''}:${decision.app || ''}:${decision.element_index || ''}:${Math.round((Number(decision.x) || 0) / 25)},${Math.round((Number(decision.y) || 0) / 25)}:${decision.direction || ''}:${decision.key || ''}:${textSig}`
      actionSigs.push(sig)
      let repeatCount = 1
      for (let i = actionSigs.length - 2; i >= 0; i -= 1) {
        if (actionSigs[i] === sig) repeatCount += 1
        else break
      }
      return {
        sig,
        repeatCount,
        shouldAbort: repeatCount >= abortAt,
      }
    },
  }
}
