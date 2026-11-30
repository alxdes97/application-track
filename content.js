const FINAL = /\b(submit|sent|send application|complete application|finish application)\b/i;
const NOT_FINAL = /\b(next|continue|back|previous|cancel|save draft)\b/i;
const CONFIRMATION = /thank you for applying|thanks for applying|thank you for your application|thanks for your application|thank you for reaching out|thanks for reaching out|your application (?:has been |was )?(?:successfully )?submitted|application (?:has been |was )?successfully submitted|\bapplication submitted\b|\bsubmitted successfully\b|successfully submitted your application|successfully applied|we (?:have )?received your application|your application (?:has been|was) received|application received|your application (?:was|has been) sent|you(?:'|’)ve applied|you have applied|application complete|we(?:'|’)ll contact you if there are next steps|we will be in touch|we(?:'|’)ll be in touch/i;

let armedUntil = 0;
let preArmConfirmation = '';
let baselineFrozen = false;
let baselineReady = false;

function isEmbedLocation() {
  const host = location.hostname;
  const path = location.pathname;
  if (/(^|\.)recaptcha\.net$/i.test(host)) return true;
  if (/(^|\.)google\.com$/i.test(host) && /recaptcha/i.test(path)) return true;
  if (/(^|\.)gstatic\.com$/i.test(host)) return true;
  if (/(^|\.)hcaptcha\.com$/i.test(host)) return true;
  if (/(^|\.)cloudflare\.com$/i.test(host) && /challenge|turnstile/i.test(path)) return true;
  return false;
}

function isMailbox(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (/(^|\.)mail\.google\.com$/.test(host) || host === 'gmail.com' || host === 'inbox.google.com') return true;
    if (/(^|\.)outlook\.(live|office|office365)\.com$/.test(host) || host === 'outlook.cloud.microsoft') return true;
    if (/(^|\.)mail\.yahoo\./.test(host)) return true;
    if (host === 'mail.proton.me' || host === 'mail.protonmail.com' || host === 'app.proton.me') return true;
    if (/(^|\.)mail\.aol\.com$/.test(host) || /(^|\.)mail\.zoho\.com$/.test(host)) return true;
    if (/(^|\.)fastmail\.com$/.test(host) || host === 'app.hey.com' || /(^|\.)superhuman\.com$/.test(host)) return true;
    if (host === 'www.icloud.com' && /^\/mail(\/|$)/.test(parsed.pathname)) return true;
    if (/^webmail\./.test(host)) return true;
    return false;
  } catch {
    return false;
  }
}

function domainOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').replace(/\s*\*\s*/g, ' ').trim();
}

function genericLabel(value) {
  return /^(search|select(?:\.\.\.)?|textbox|empty|drop or select.*|total \d+ files? selected)$/i.test(cleanText(value));
}

function humanize(value) {
  const words = cleanText(String(value || '').replace(/[_.:-]+/g, ' '));
  if (!words || genericLabel(words)) return '';
  return words.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()).slice(0, 180);
}

function labelledBy(element) {
  if (!(element instanceof Element)) return '';
  const ids = String(element.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
  const labelId = ids.find((id) => /-label$/.test(id));
  if (!labelId) return '';
  return cleanText(document.getElementById(labelId)?.innerText).slice(0, 180);
}

function fieldLabelText(field) {
  if (!(field instanceof Element)) return '';
  const nodes = field.querySelectorAll('[id$="-label"]');
  for (const node of nodes) {
    if (node.closest('[data-testid="field"]') === field) return cleanText(node.innerText).slice(0, 180);
  }
  return '';
}

function labelFor(element) {
  const direct = labelledBy(element);
  if (direct && !genericLabel(direct)) return direct;
  const host = element.closest?.('label');
  const hostLabel = host ? labelledBy(host) : '';
  if (hostLabel && !genericLabel(hostLabel)) return hostLabel;
  const field = element.closest?.('[data-testid="field"]');
  const fieldLabel = fieldLabelText(field);
  if (fieldLabel && !genericLabel(fieldLabel)) return fieldLabel;
  const option = element.id ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`) : null;
  const optionText = cleanText(option?.innerText);
  const legend = cleanText(element.closest('fieldset')?.querySelector('legend')?.innerText);
  if (legend && optionText && legend !== optionText) return `${legend}: ${optionText}`.slice(0, 180);
  if (optionText && !genericLabel(optionText)) return optionText.slice(0, 180);
  const upload = cleanText(element.closest('.file-upload')?.querySelector('.upload-label, .label')?.innerText);
  if (upload && !genericLabel(upload)) return upload.slice(0, 180);
  const wrapping = element.closest('label');
  if (wrapping && !hostLabel) {
    const text = cleanText(wrapping.innerText.replace(element.value || '', ''));
    if (text && text.length <= 80 && !genericLabel(text)) return text.slice(0, 180);
  }
  const named = humanize(element.getAttribute?.('data-input') || element.getAttribute?.('data-testid') || '');
  if (named) return named;
  const fallback = cleanText(element.getAttribute('aria-label') || element.getAttribute('placeholder'));
  if (genericLabel(fallback)) {
    const code = element.closest?.('[data-testid$="-code"]');
    const outer = code?.parentElement?.closest('[data-testid="field"]');
    const phoneLabel = fieldLabelText(outer);
    if (phoneLabel) return `${phoneLabel} country code`.slice(0, 180);
    return '';
  }
  return fallback.slice(0, 180);
}

function customSelectValue(element) {
  const root = element.closest('.select__control, .select, .select__container');
  if (!root) return '';
  const chosen = root.querySelectorAll('.select__single-value, .select__multi-value__label');
  return [...chosen].map((node) => cleanText(node.innerText)).filter(Boolean).join(', ');
}

function selectValue(element) {
  const marked = [...element.options].filter((option) => option.getAttribute('aria-selected') === 'true' && String(option.value || '').trim());
  const selected = marked.length
    ? marked
    : [...element.selectedOptions].filter((option) => String(option.value || '').trim());
  return selected.map((option) => cleanText(option.text) || option.value).filter(Boolean).join(', ');
}

function fieldValue(element) {
  const chosen = customSelectValue(element);
  if (chosen) return chosen;
  if (element instanceof HTMLSelectElement) return selectValue(element);
  if (element instanceof HTMLInputElement && element.type === 'file') {
    const named = [...(element.files || [])].map((file) => file.name).filter(Boolean).join(', ');
    if (named) return named;
    const field = element.closest('[data-testid="field"], label') || element.parentElement;
    const status = cleanText(field?.querySelector('[role="status"]')?.textContent);
    const uploaded = status.match(/file\s+(.+?)\s+uploaded successfully/i);
    if (uploaded) return uploaded[1];
    const chip = field?.querySelector('[data-testid="chip"] [id$="-content"]') || field?.querySelector('[data-testid="chip"]');
    return cleanText(chip?.textContent).replace(/\bremove\b/ig, '').replace(/\s+/g, ' ').trim();
  }
  if (element instanceof HTMLInputElement && (element.type === 'checkbox' || element.type === 'radio')) {
    if (!element.checked) return '';
    const option = element.id ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`) : null;
    return cleanText(option?.innerText) || element.value || 'yes';
  }
  return element.value || '';
}

const captured = new Map();

function rememberField(label, name, value) {
  const cleanLabel = cleanText(label).slice(0, 180);
  const cleanValue = cleanText(value).slice(0, 2000);
  if (!cleanLabel || !cleanValue || genericLabel(cleanLabel) || genericLabel(cleanValue)) return;
  if (/^no files added$/i.test(cleanValue)) return;
  const cleanName = String(name || '').slice(0, 180);
  const key = `${cleanLabel}|${cleanName}`;
  captured.set(key, { key, label: cleanLabel, name: cleanName, value: cleanValue });
}

function collectChoices() {
  document.querySelectorAll('[role="radiogroup"]').forEach((group) => {
    const chosen = group.querySelector('[role="radio"][aria-checked="true"]');
    if (!chosen) return;
    const field = group.closest('[data-testid="field"]');
    const label = fieldLabelText(field) || humanize(group.getAttribute('data-testid') || '');
    rememberField(label, group.getAttribute('data-testid') || '', chosen.innerText);
  });
  document.querySelectorAll('[role="combobox"]').forEach((box) => {
    if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement || box instanceof HTMLSelectElement) return;
    rememberField(labelFor(box), box.id || '', box.innerText);
  });
}

function collect() {
  const domain = domainOf(location.href);
  if (!domain) return;
  for (const key of [...captured.keys()]) {
    if (String(key).startsWith('page-html:')) captured.delete(key);
  }
  const controls = document.querySelectorAll('input, textarea, select');
  for (const element of controls) {
    if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)) continue;
    const type = (element.getAttribute('type') || element.tagName).toLowerCase();
    if (['password', 'hidden', 'submit', 'button', 'image', 'reset', 'search'].includes(type)) continue;
    if (element.closest('[role="radiogroup"], .iti__dropdown-content, .grecaptcha-badge, .picker-dialog')) continue;
    if (element.classList.contains('g-recaptcha-response')) continue;
    const name = element.getAttribute('name') || element.id || '';
    if (/csrf|authenticity|token|recaptcha/i.test(name)) continue;
    const value = fieldValue(element).trim();
    if (!value) continue;
    rememberField(labelFor(element), name, value);
  }
  collectChoices();
  if (captured.size === 0) return;
  const fields = [...captured.values()];
  // Tell the background only when an answer, the address or the title changed.
  const signature = JSON.stringify([location.href, document.title, fields]);
  if (signature === lastSentFields) return;
  lastSentFields = signature;
  chrome.runtime.sendMessage({
    type: 'fields',
    domain,
    url: location.href,
    title: document.title,
    fields,
  });
}

let lastSentFields = '';

function controlText(element) {
  return `${element.innerText || ''} ${element.value || ''} ${element.getAttribute('aria-label') || ''}`.trim();
}

function isSubmitControl(element) {
  const type = (element.getAttribute('type') || '').toLowerCase();
  const tag = element.tagName;
  if (type === 'submit' && (tag === 'INPUT' || tag === 'BUTTON')) return true;
  return tag === 'BUTTON' && !type && !!element.closest('form');
}

function isFinalSubmit(element) {
  const text = controlText(element);
  if (text && NOT_FINAL.test(text)) return false;
  if (text && FINAL.test(text)) return true;
  return isSubmitControl(element);
}

function isButtonLike(element) {
  if (!(element instanceof Element)) return false;
  const tag = element.tagName;
  const type = (element.getAttribute('type') || '').toLowerCase();
  const role = (element.getAttribute('role') || '').toLowerCase();
  return tag === 'BUTTON' || type === 'submit' || role === 'button' || /-button$/i.test(tag);
}

function buttonPath(event) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  const buttons = [];
  for (const node of path) {
    if (isButtonLike(node)) buttons.push(node);
  }
  if (buttons.length === 0) {
    const target = event.target instanceof Element ? event.target : null;
    const closest = target ? target.closest('button, input[type="submit"], [role="button"]') : null;
    if (closest) buttons.push(closest);
  }
  return buttons;
}

function eventIsFinalSubmit(event) {
  const buttons = buttonPath(event);
  const innermost = buttons[0] ? controlText(buttons[0]) : '';
  if (innermost && NOT_FINAL.test(innermost) && !FINAL.test(innermost)) return false;
  if (buttons.some((node) => isFinalSubmit(node))) return true;
  if (buttons.length > 0) return false;
  let node = event.target instanceof Element ? event.target : null;
  for (let depth = 0; node && depth < 5; depth += 1, node = node.parentElement) {
    const text = controlText(node);
    if (text && text.length <= 80 && FINAL.test(text) && !NOT_FINAL.test(text)) return true;
  }
  return false;
}

const ARM_MS = 20000;

function publishArm(until) {
  armedUntil = Math.max(armedUntil, until);
  chrome.runtime.sendMessage({
    type: 'arm',
    domain: domainOf(location.href),
    url: location.href,
    title: document.title,
    until: armedUntil,
  });
}

function arm() {
  if (!baselineFrozen) {
    preArmConfirmation = visibleConfirmation();
    baselineFrozen = true;
  }
  publishArm(Date.now() + ARM_MS);
}

function isHiddenBox(element) {
  if (!(element instanceof Element)) return false;
  if (element.hidden || element.getAttribute('aria-hidden') === 'true') return true;
  const style = getComputedStyle(element);
  return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number.parseFloat(style.opacity) === 0;
}

function captchaChallengeOpen() {
  const frames = document.querySelectorAll(
    'iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[title*="recaptcha challenge" i], iframe[src*="hcaptcha.com"], iframe[src*="challenges.cloudflare.com"]'
  );
  for (const frame of frames) {
    let node = frame;
    let hidden = false;
    while (node && node !== document.documentElement) {
      if (isHiddenBox(node)) {
        hidden = true;
        break;
      }
      node = node.parentElement;
    }
    if (!hidden) return true;
  }
  return false;
}

function holdArmForCaptcha() {
  if (!baselineFrozen || reportedConfirmation || !captchaChallengeOpen()) return;
  const until = Date.now() + ARM_MS;
  if (armedUntil >= until - 5000) return;
  publishArm(until);
}

function snippetAround(source, match) {
  const start = Math.max(0, match.index - 40);
  return source.slice(start, match.index + match[0].length + 80).trim();
}

function matchConfirmation(source) {
  const flat = String(source || '').replace(/\s+/g, ' ');
  const match = flat.match(CONFIRMATION);
  if (!match || match.index == null) return '';
  return snippetAround(flat, match);
}

function isConcealed(element) {
  if (!(element instanceof Element)) return false;
  if (element.hidden || element.getAttribute('aria-hidden') === 'true') return true;
  const style = getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.contentVisibility === 'hidden') return true;
  if (Number.parseFloat(style.opacity) === 0) return true;
  if (typeof element.checkVisibility === 'function') {
    try {
      if (!element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return true;
    } catch {
      // The visibility check above still applies.
    }
  }
  return false;
}

function urlLooksConfirmed() {
  let path = `${location.pathname}${location.hash}`;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw path when it is not valid encoding.
  }
  return CONFIRMATION.test(`${document.title}\n${path}`.replace(/[-_]+/g, ' '));
}

function visibleConfirmation() {
  let tail = '';
  let found = '';
  function take(text) {
    if (found || !text) return;
    tail = `${tail} ${text}`.replace(/\s+/g, ' ');
    if (tail.length > 2000) tail = tail.slice(-2000);
    const match = tail.match(CONFIRMATION);
    if (match && match.index != null) found = snippetAround(tail, match);
  }
  function walk(node) {
    if (!node || found) return;
    if (node.nodeType === Node.TEXT_NODE) {
      take(node.textContent || '');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = node.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') return;
      if (isConcealed(node)) return;
    }
    if (node.shadowRoot) walk(node.shadowRoot);
    for (const child of node.childNodes) walk(child);
  }
  walk(document.body || document.documentElement);
  return found;
}

let reportedConfirmation = false;
let reporting = false;

function reportConfirmation() {
  if (reportedConfirmation || reporting || !baselineReady || Date.now() >= armedUntil) return;
  const confirmation = visibleConfirmation();
  if (!confirmation || confirmation === preArmConfirmation) return;
  reporting = true;
  collect();
  const payload = {
    type: 'success',
    domain: domainOf(location.href),
    url: location.href,
    title: document.title,
    confirmation,
    reason: 'confirmation',
    fields: [...captured.values()],
  };
  chrome.runtime.sendMessage({
    type: 'arm',
    domain: payload.domain,
    url: payload.url,
    title: payload.title,
    until: armedUntil,
  }, () => {
    chrome.runtime.sendMessage(payload, (response) => {
      reporting = false;
      if (chrome.runtime.lastError || !response?.ok) return;
      reportedConfirmation = true;
    });
  });
}

if (!isEmbedLocation() && !isMailbox(location.href)) {
  document.addEventListener('input', () => collect(), true);
  document.addEventListener('change', () => collect(), true);
  window.addEventListener('pagehide', () => collect());
  document.addEventListener('click', (event) => {
    collect();
    if (eventIsFinalSubmit(event)) arm();
    setTimeout(reportConfirmation, 400);
    setTimeout(reportConfirmation, 1500);
  }, true);
  document.addEventListener('submit', (event) => {
    const submitter = event.submitter;
    if (submitter) {
      if (isFinalSubmit(submitter)) arm();
      return;
    }
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const control = [...form.querySelectorAll('button, input[type="submit"]')].find((element) => isFinalSubmit(element));
    if (control) arm();
  }, true);

  const hookUrl = typeof chrome.runtime.getURL === 'function' ? chrome.runtime.getURL('page-hook.js') : '';
  if (hookUrl) {
    const hook = document.createElement('script');
    hook.src = hookUrl;
    hook.async = false;
    (document.documentElement || document.head).appendChild(hook);
    hook.onload = () => hook.remove();
  }

  // Until a final submit arms this frame, only answers are collected. The full
  // page scan for a confirmation runs while armed; arm() takes the baseline.
  function watchConfirmation() {
    pageChanged = false;
    collect();
    if (!baselineReady) return;
    holdArmForCaptcha();
    if (Date.now() < armedUntil) reportConfirmation();
  }

  function isArmed() {
    return Date.now() < armedUntil;
  }

  let pageChanged = true;

  chrome.runtime.sendMessage({ type: 'armed-status' }, (response) => {
    if (!chrome.runtime.lastError && response?.armed && response.until > Date.now()) {
      armedUntil = response.until;
    }
    const arrivedSubmitted = Date.now() < armedUntil && (urlLooksConfirmed() || !!visibleConfirmation());
    if (!baselineFrozen && !arrivedSubmitted) preArmConfirmation = visibleConfirmation();
    baselineReady = true;
    if (arrivedSubmitted) reportConfirmation();
  });

  let confirmationQueued = false;
  const confirmationObserver = new MutationObserver(() => {
    pageChanged = true;
    if (reportedConfirmation || confirmationQueued || !isArmed()) return;
    confirmationQueued = true;
    setTimeout(() => {
      confirmationQueued = false;
      watchConfirmation();
    }, 250);
  });
  confirmationObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  const confirmationPoll = setInterval(() => {
    if (reportedConfirmation) {
      clearInterval(confirmationPoll);
      confirmationObserver.disconnect();
      return;
    }
    // A quiet, unarmed page has nothing new to read.
    if (!isArmed() && !pageChanged) return;
    watchConfirmation();
  }, 1000);
}
