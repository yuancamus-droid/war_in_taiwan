// 赞助弹窗：入口按钮在页面顶部的提示条里，始终显示。收款方式来自 config/site.json；
// 没有配置时弹窗如实说明“尚未开通”，不显示任何收款信息。
import { el } from './format.js';
import { localized, t } from './i18n.js';

async function copyText(value, source) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // 非 https 页面没有剪贴板权限：选中文字，让用户自己按 Ctrl+C。
    window.getSelection()?.selectAllChildren(source);
    return false;
  }
}

function methodRow(method) {
  const label = localized(method.label, method.labelEn);
  const note = localized(method.note, method.noteEn);
  let body;
  if (method.type === 'link') {
    body = el('a', { class: 'button', href: method.value, text: t('action.open') });
  } else if (method.type === 'qr') {
    body = el('img', { class: 'donate-qr', src: method.value, alt: t('donate.qrAlt', { label }) });
  } else {
    const code = el('code', { text: method.value });
    const copy = el('button', { class: 'button button-plain', type: 'button', text: t('action.copy') });
    copy.addEventListener('click', async () => {
      if (!(await copyText(method.value, code))) return;
      copy.textContent = t('action.copied');
      setTimeout(() => {
        copy.textContent = t('action.copy');
      }, 1500);
    });
    body = el('div', { class: 'donate-address' }, [code, copy]);
  }
  return el('li', { class: 'donate-method' }, [el('h3', { text: label }), note ? el('p', { class: 'hint', text: note }) : null, body]);
}

/**
 * @param {{button: HTMLButtonElement, dialog: HTMLDialogElement}} elements
 */
export function setupDonation({ button, dialog }) {
  let donation = null;
  // 服务器的数据到达之前不知道有没有配置收款方式，这段时间显示“正在加载”。
  let loaded = false;
  let signature = '';

  function build() {
    const close = el('button', { class: 'button button-plain', type: 'button', text: t('action.close') });
    close.addEventListener('click', () => dialog.close());
    let content;
    if (donation) {
      content = [
        el('p', { text: localized(donation.message, donation.messageEn) || t('donate.intro') }),
        el('p', { class: 'hint', text: t('donate.check') }),
        el('ul', { class: 'donate-methods' }, donation.methods.map(methodRow)),
      ];
    } else if (loaded) {
      content = [el('p', { text: t('donate.pending') }), el('p', { class: 'hint', text: t('donate.pendingHow') })];
    } else {
      content = [el('p', { text: t('donate.loading') })];
    }
    dialog.replaceChildren(
      el('div', { class: 'dialog-body' }, [el('h2', { id: 'donate-title', text: t('donate.title') }), ...content, el('div', { class: 'dialog-actions' }, [close])]),
    );
  }

  /** 每次轮询都会调用；内容没变时不重建，免得打断正在看弹窗的用户。 */
  function update(next) {
    const nextSignature = JSON.stringify(next ?? null);
    if (nextSignature === signature) return;
    signature = nextSignature;
    donation = next ?? null;
    loaded = true;
    build();
  }

  button.addEventListener('click', () => {
    dialog.showModal();
  });
  // 点击弹窗外的遮罩关闭。
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });

  return { update, refresh: build };
}
