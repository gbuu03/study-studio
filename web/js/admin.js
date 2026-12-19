// Admin (#/admin): users, invite codes and storage overview.
import { api } from './api.js';
import { icon } from './icons.js';
import {
  esc,
  fmtNum,
  fmtBytes,
  fmtDate,
  fmtDateTime,
  relTime,
  toast,
  confirmDialog,
  promptDialog,
  openModal,
  copyText,
  errorState,
  spinnerHtml,
} from './ui.js';
import { state } from './store.js';

function initialsOf(name, email) {
  const src = String(name || email || '?').trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function statTile(ic, cls, val, label, sub) {
  return `<div class="stat-tile">
    <span class="stat-ic ${cls}">${icon(ic, 18)}</span>
    <div style="min-width:0">
      <div class="stat-val">${val}</div>
      <div class="stat-lab">${esc(label)}</div>
      ${sub ? `<div class="stat-sub">${esc(sub)}</div>` : ''}
    </div>
  </div>`;
}

export async function mount(el, ctx) {
  let stopped = false;
  let loading = true;
  let loadErr = '';
  let data = null;
  let newInvite = null;
  let testPassword = null; // { email, password }

  async function load(silent = false) {
    if (!silent) {
      loading = true;
      paint();
    }
    try {
      const r = await api('/admin/overview');
      if (stopped) return;
      data = r;
      loading = false;
      loadErr = '';
      paint();
    } catch (e) {
      if (stopped) return;
      loading = false;
      loadErr = e && e.message ? e.message : 'Không tải được dữ liệu quản trị.';
      if (silent) toast(loadErr, 'error');
      else paint();
    }
  }

  function inviteStatus(inv) {
    if (inv.used) return `<span class="badge badge-success">${icon('check', 11)} Đã dùng</span>${inv.usedByEmail ? `<div class="adm-sub">${esc(inv.usedByEmail)}</div>` : ''}`;
    if (inv.expired) return '<span class="badge badge-danger">Hết hạn</span>';
    return '<span class="badge badge-accent">Hiệu lực</span>';
  }

  function invitesTableHtml(invites) {
    if (!invites.length) {
      return `<div class="adm-empty">${icon('key', 22)}<div><b>Chưa có mã mời nào</b><span>Tạo mã mời đầu tiên ở biểu mẫu phía trên để cấp tài khoản cho người học.</span></div></div>`;
    }
    const rows = invites
      .map(
        (inv) => `<tr data-invite="${esc(inv.code)}">
          <td>
            <div class="adm-code-line"><code class="adm-code">${esc(inv.code)}</code><button type="button" class="icon-btn sm" data-inv-act="copy" data-code="${esc(inv.code)}" title="Sao chép mã mời" aria-label="Sao chép mã mời ${esc(inv.code)}">${icon('copy', 14)}</button></div>
          </td>
          <td>
            ${inv.email ? `<div class="adm-strong">${esc(inv.email)}</div>` : '<div class="adm-muted">Mọi email</div>'}
            ${inv.note ? `<div class="adm-sub">${esc(inv.note)}</div>` : ''}
          </td>
          <td class="adm-nowrap"><div>${esc(fmtDate(inv.expiresAt))}</div><div class="adm-sub">Tạo ${esc(relTime(inv.createdAt))}</div></td>
          <td>${inviteStatus(inv)}</td>
          <td class="adm-right">${
            inv.used
              ? `<span class="adm-muted">${inv.usedAt ? esc(relTime(inv.usedAt)) : ''}</span>`
              : `<button type="button" class="icon-btn sm" data-inv-act="revoke" data-code="${esc(inv.code)}" title="Thu hồi mã mời" aria-label="Thu hồi mã mời ${esc(inv.code)}">${icon('trash', 15)}</button>`
          }</td>
        </tr>`
      )
      .join('');
    return `<div class="table-wrap"><table class="data-table adm-table">
      <thead><tr><th>Mã mời</th><th>Email / ghi chú</th><th>Hạn dùng</th><th>Trạng thái</th><th class="adm-right">Thao tác</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  function usersTableHtml(users) {
    const me = state.user || {};
    const rows = users
      .map((u) => {
        const self = Number(u.id) === Number(me.id);
        const isAdmin = u.role === 'admin';
        const display = u.name || String(u.email || '').split('@')[0];
        return `<tr data-user="${u.id}">
          <td>
            <div class="adm-user">
              <span class="side-avatar adm-avatar" aria-hidden="true">${esc(initialsOf(u.name, u.email))}</span>
              <div class="adm-user-main">
                <div class="adm-strong">${esc(display)}${self ? ' <span class="badge badge-accent">Bạn</span>' : ''}</div>
                <div class="adm-sub">${esc(u.email)}</div>
              </div>
            </div>
          </td>
          <td><span class="badge ${isAdmin ? 'badge-accent' : 'badge-muted'}">${isAdmin ? `${icon('shield', 11)} Quản trị` : 'Người dùng'}</span></td>
          <td>
            <div class="adm-strong">${fmtNum(u.docsCount)} tài liệu</div>
            <div class="adm-sub">${esc(fmtBytes(u.storageBytes || 0))} · ${u.activeSessions || 0} phiên</div>
          </td>
          <td>
            <div>${esc(fmtDate(u.createdAt))}</div>
            <div class="adm-sub">${u.lastLoginAt ? `Đăng nhập ${esc(relTime(u.lastLoginAt))}` : 'Chưa đăng nhập'}</div>
          </td>
          <td>${u.disabled ? '<span class="badge badge-danger">Đã khoá</span>' : '<span class="badge badge-success">Hoạt động</span>'}</td>
          <td class="adm-right">
            <div class="adm-actions">
              ${
                self
                  ? '<span class="adm-muted">Đổi mật khẩu trong Cài đặt</span>'
                  : `<button type="button" class="icon-btn sm" data-user-act="toggle" data-id="${u.id}" title="${u.disabled ? 'Mở khoá tài khoản' : 'Khoá tài khoản'}" aria-label="${u.disabled ? 'Mở khoá' : 'Khoá'} tài khoản ${esc(u.email)}">${icon(u.disabled ? 'checkCircle' : 'xCircle', 16)}</button>
                     <button type="button" class="icon-btn sm" data-user-act="reset" data-id="${u.id}" title="Đặt lại mật khẩu" aria-label="Đặt lại mật khẩu ${esc(u.email)}">${icon('key', 16)}</button>
                     <button type="button" class="icon-btn sm danger" data-user-act="delete" data-id="${u.id}" title="Xoá người dùng" aria-label="Xoá người dùng ${esc(u.email)}">${icon('trash', 16)}</button>`
              }
            </div>
          </td>
        </tr>`;
      })
      .join('');
    return `<div class="table-wrap"><table class="data-table adm-table">
      <thead><tr><th>Người dùng</th><th>Vai trò</th><th>Thư viện</th><th>Tham gia / đăng nhập</th><th>Trạng thái</th><th class="adm-right">Thao tác</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  function paint() {
    if (stopped) return;
    if (loading && !data) {
      el.innerHTML = `<div class="card">${spinnerHtml('Đang tải dữ liệu quản trị…')}</div>`;
      return;
    }
    if (loadErr && !data) {
      el.innerHTML = `<div class="card" style="max-width:620px;margin:20px auto">${errorState(loadErr)}</div>`;
      el.querySelector('[data-act="retry"]')?.addEventListener('click', () => load());
      return;
    }
    const ov = data.overview || {};
    const users = data.users || [];
    const invites = data.invites || [];
    el.innerHTML = `<div id="admRoot">
      <div class="page-head">
        <div>
          <h1>Quản trị</h1>
          <p class="sub">Quản lý tài khoản, mã mời đăng ký và dung lượng lưu trữ. Người dùng mới chỉ đăng ký được khi có mã mời hợp lệ.</p>
        </div>
        <div class="page-actions">
          <button type="button" class="btn btn-outline btn-sm" id="admRefresh">${icon('refresh', 15)} Làm mới</button>
        </div>
      </div>
      <div class="grid grid-4" style="margin-bottom:18px">
        ${statTile('user', '', fmtNum(ov.users || 0), 'Người dùng', `${fmtNum(ov.admins || 0)} quản trị · ${fmtNum(ov.disabled || 0)} đã khoá`)}
        ${statTile('key', 'amber', fmtNum(ov.invitesActive || 0), 'Mã mời đang hiệu lực', `${fmtNum(ov.invitesUsed || 0)} mã đã sử dụng`)}
        ${statTile('bookOpen', 'green', fmtNum(ov.docs || 0), 'Tài liệu trong hệ thống', `${fmtNum(ov.activeSessions || 0)} phiên đang đăng nhập`)}
        ${statTile('database', 'blue', esc(fmtBytes(ov.storageBytes || 0)), 'Dung lượng tài liệu', 'Tệp gốc của người dùng')}
      </div>
      <div class="admin-grid">
        <section class="card admin-card" id="admInvites">
          <div class="adm-card-head">
            <div>
              <h2>${icon('key', 18)} Mã mời đăng ký</h2>
              <p class="card-desc">Mỗi mã mời dùng được một lần. Có thể gắn mã với một email cụ thể hoặc để mở cho bất kỳ email nào.</p>
            </div>
          </div>
          <form id="admInviteForm" class="admin-invite-form" novalidate>
            <div class="field">
              <label for="admInvEmail">Email được phép (tuỳ chọn)</label>
              <input class="input" id="admInvEmail" type="email" placeholder="banhoc@example.com" autocomplete="off" spellcheck="false">
            </div>
            <div class="field-row">
              <div class="field">
                <label for="admInvNote">Ghi chú (tuỳ chọn)</label>
                <input class="input" id="admInvNote" type="text" maxlength="120" placeholder="Ví dụ: lớp PMP tháng 12" autocomplete="off">
              </div>
              <div class="field">
                <label for="admInvDays">Hiệu lực</label>
                <select class="input" id="admInvDays">
                  <option value="1">1 ngày</option>
                  <option value="3">3 ngày</option>
                  <option value="7">7 ngày</option>
                  <option value="14" selected>14 ngày</option>
                  <option value="30">30 ngày</option>
                </select>
              </div>
            </div>
            <div class="adm-form-foot">
              <span class="hint">${icon('info', 13)} Mã mời chỉ hiển thị đầy đủ sau khi tạo — hãy sao chép và gửi cho người học.</span>
              <button type="submit" class="btn btn-primary" id="admInvCreate">${icon('plus', 16)} Tạo mã mời</button>
            </div>
          </form>
          ${
            newInvite
              ? `<div class="invite-new" role="status">
                  <div><span>Mã mời mới · hết hạn ${esc(fmtDate(newInvite.expires_at || newInvite.expiresAt))}</span><b class="adm-code">${esc(newInvite.code)}</b>${newInvite.email ? `<em>Dành cho ${esc(newInvite.email)}</em>` : ''}</div>
                  <button type="button" class="btn btn-outline btn-sm" data-inv-act="copy" data-code="${esc(newInvite.code)}">${icon('copy', 14)} Sao chép mã</button>
                </div>`
              : ''
          }
          ${invitesTableHtml(invites)}
        </section>
        <section class="card admin-card" id="admUsers">
          <div class="adm-card-head">
            <div>
              <h2>${icon('user', 18)} Người dùng <span class="badge badge-muted">${fmtNum(users.length)}</span></h2>
              <p class="card-desc">Khoá/mở tài khoản, đặt lại mật khẩu hoặc xoá người dùng. Xoá người dùng sẽ xoá toàn bộ tài liệu và dữ liệu học của họ.</p>
            </div>
          </div>
          ${usersTableHtml(users)}
        </section>
      </div>
    </div>`;

    bind();
  }

  function bind() {
    el.querySelector('#admRefresh')?.addEventListener('click', () => load());
    el.querySelector('#admInviteForm')?.addEventListener('submit', onCreateInvite);
    el.querySelectorAll('[data-inv-act]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const code = btn.dataset.code;
        if (btn.dataset.invAct === 'copy') {
          await copyText(code);
          toast('Đã sao chép mã mời.', 'success', 1800);
        } else if (btn.dataset.invAct === 'revoke') {
          const ok = await confirmDialog({
            title: 'Thu hồi mã mời',
            message: `Thu hồi mã mời ${code}? Mã này sẽ không thể dùng để đăng ký nữa.`,
            okLabel: 'Thu hồi',
            danger: true,
          });
          if (!ok) return;
          try {
            await api('/admin/invites/' + encodeURIComponent(code), { method: 'DELETE' });
            if (newInvite && newInvite.code === code) newInvite = null;
            toast('Đã thu hồi mã mời.', 'success');
            await load(true);
          } catch (e) {
            toast(e && e.message ? e.message : 'Không thu hồi được mã mời.', 'error');
          }
        }
      })
    );
    el.querySelectorAll('[data-user-act]').forEach((btn) =>
      btn.addEventListener('click', () => onUserAction(btn.dataset.userAct, Number(btn.dataset.id), btn))
    );
  }

  async function onCreateInvite(e) {
    e.preventDefault();
    const email = String(el.querySelector('#admInvEmail')?.value || '').trim();
    const note = String(el.querySelector('#admInvNote')?.value || '').trim();
    const expiresDays = Number(el.querySelector('#admInvDays')?.value || 14);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast('Email không hợp lệ.', 'error');
      el.querySelector('#admInvEmail')?.focus();
      return;
    }
    const btn = el.querySelector('#admInvCreate');
    if (btn) btn.disabled = true;
    try {
      const r = await api('/admin/invites', { method: 'POST', body: { email, note, expiresDays } });
      newInvite = r.invite || null;
      toast('Đã tạo mã mời mới.', 'success');
      await load(true);
      if (newInvite) {
        try {
          await copyText(newInvite.code);
          toast('Mã mời đã được sao chép vào bộ nhớ tạm.', 'success', 2200);
        } catch {}
      }
    } catch (err) {
      if (btn) btn.disabled = false;
      toast(err && err.message ? err.message : 'Không tạo được mã mời.', 'error');
    }
  }

  function showPasswordModal(email, password) {
    const m = openModal({
      title: 'Mật khẩu mới',
      html: `<div class="field mb-0">
        <label for="admTempPw">Mật khẩu mới cho <b>${esc(email)}</b></label>
        <div class="input-group">
          <input class="input" id="admTempPw" type="text" readonly value="${esc(password)}" style="font-family:var(--font-mono);font-weight:600">
          <button type="button" class="btn btn-outline" id="admCopyPw">${icon('copy', 15)} Sao chép</button>
        </div>
        <div class="hint">${icon('info', 13)} Hãy gửi mật khẩu này cho người dùng. Các phiên đăng nhập cũ đã bị đăng xuất; người dùng nên đổi mật khẩu trong Cài đặt → Tài khoản sau khi đăng nhập.</div>
      </div>`,
      footer: `<button type="button" class="btn btn-primary" data-modal-close>Đã hiểu</button>`,
    });
    m.bodyEl.querySelector('#admCopyPw')?.addEventListener('click', async () => {
      await copyText(password);
      toast('Đã sao chép mật khẩu.', 'success', 1800);
    });
  }

  async function onUserAction(act, id, btn) {
    const u = (data?.users || []).find((x) => Number(x.id) === Number(id));
    if (!u) return;
    if (act === 'toggle') {
      const nextDisabled = !u.disabled;
      const ok = await confirmDialog({
        title: nextDisabled ? 'Khoá tài khoản' : 'Mở khoá tài khoản',
        message: nextDisabled
          ? `Khoá tài khoản ${u.email}? Người dùng sẽ bị đăng xuất và không thể đăng nhập cho đến khi được mở khoá.`
          : `Mở khoá tài khoản ${u.email}? Người dùng sẽ có thể đăng nhập trở lại.`,
        okLabel: nextDisabled ? 'Khoá tài khoản' : 'Mở khoá',
        danger: nextDisabled,
      });
      if (!ok) return;
      try {
        await api('/admin/users/' + id, { method: 'PATCH', body: { disabled: nextDisabled } });
        toast(nextDisabled ? 'Đã khoá tài khoản.' : 'Đã mở khoá tài khoản.', 'success');
        await load(true);
      } catch (e) {
        toast(e && e.message ? e.message : 'Không cập nhật được tài khoản.', 'error');
      }
      return;
    }
    if (act === 'reset') {
      const value = await promptDialog({
        title: 'Đặt lại mật khẩu',
        label: `Mật khẩu mới cho ${u.email}`,
        placeholder: 'Để trống để tạo mật khẩu tạm',
        hint: 'Tối thiểu 8 ký tự. Để trống hệ thống sẽ tạo mật khẩu tạm.',
        okLabel: 'Đặt lại mật khẩu',
        maxlength: 200,
      });
      if (value === null || value === undefined) return;
      const pw = String(value || '');
      if (pw && pw.length < 8) {
        toast('Mật khẩu phải có ít nhất 8 ký tự.', 'error');
        return;
      }
      try {
        const r = await api('/admin/users/' + id + '/reset-password', { method: 'POST', body: { password: pw } });
        toast('Đã đặt lại mật khẩu.', 'success');
        await load(true);
        if (r && r.tempPassword) showPasswordModal(u.email, r.tempPassword);
      } catch (e) {
        toast(e && e.message ? e.message : 'Không đặt lại được mật khẩu.', 'error');
      }
      return;
    }
    if (act === 'delete') {
      const ok = await confirmDialog({
        title: 'Xoá người dùng',
        message: `Xoá vĩnh viễn tài khoản ${u.email}?\n\nToàn bộ tài liệu, tệp tải lên, ghi chú, thẻ ghi nhớ, lịch sử ôn, kế hoạch, quiz và hội thoại AI của tài khoản này sẽ bị xoá. Hành động không thể hoàn tác.`,
        okLabel: 'Xoá vĩnh viễn',
        danger: true,
      });
      if (!ok) return;
      try {
        await api('/admin/users/' + id, { method: 'DELETE' });
        toast('Đã xoá người dùng.', 'success');
        await load(true);
      } catch (e) {
        toast(e && e.message ? e.message : 'Không xoá được người dùng.', 'error');
      }
    }
  }

  await load();
  return () => {
    stopped = true;
  };
}
