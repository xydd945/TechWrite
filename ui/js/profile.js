/* Local user profile and shared author helpers. */
window.SF = window.SF || {};
window.SF.profile = (function () {
  'use strict';

  var api = window.SF.api;
  var currentProfile = null;

  function fallback() {
    return {
      id: '',
      name: '未标注',
      email: '',
      initials: '?',
      color: '#8b8b8b',
      createdAt: 0
    };
  }

  function normalize(profile) {
    if (!profile || typeof profile !== 'object') return fallback();
    var name = String(profile.name || '').trim() || '未标注';
    return {
      id: String(profile.id || ''),
      name: name,
      email: String(profile.email || ''),
      initials: String(profile.initials || '').trim() || initialsOf(name),
      color: String(profile.color || '').trim() || '#61afef',
      createdAt: Number(profile.createdAt || 0)
    };
  }

  function initialsOf(name) {
    var text = String(name || '').trim();
    if (!text) return '?';
    var first = text.charAt(0);
    if (/[A-Za-z]/.test(first)) {
      var second = text.charAt(1);
      return (/[A-Za-z]/.test(second) ? first + second : first).toUpperCase();
    }
    return first;
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function avatarHtml(author, extraClass) {
    var value = normalize(author);
    return '<span class="sf-avatar ' + (extraClass || '') + '" title="' +
      escapeHtml(value.name) + '" style="--avatar-color:' + escapeHtml(value.color) + '">' +
      escapeHtml(value.initials) + '</span>';
  }

  function current() {
    return currentProfile || fallback();
  }

  function authorFields() {
    var profile = current();
    return {
      authorId: profile.id,
      authorName: profile.name,
      authorInitials: profile.initials,
      authorColor: profile.color,
      createdAt: Date.now()
    };
  }

  function stamp(target) {
    var fields = authorFields();
    Object.keys(fields).forEach(function (key) {
      if (target[key] == null || target[key] === '') target[key] = fields[key];
    });
    return target;
  }

  function touch(target) {
    var profile = current();
    target.lastEditorId = profile.id;
    target.lastEditorName = profile.name;
    target.lastEditorInitials = profile.initials;
    target.lastEditorColor = profile.color;
    target.updatedAt = Date.now();
    return target;
  }

  async function load() {
    if (!api || !api.available || !api.profileGet) return current();
    try {
      currentProfile = normalize(await api.profileGet());
    } catch (err) {
      currentProfile = fallback();
    }
    updateBindings();
    return currentProfile;
  }

  function updateBindings() {
    var profile = current();
    document.querySelectorAll('[data-profile-avatar]').forEach(function (el) {
      el.innerHTML = avatarHtml(profile);
    });
    document.querySelectorAll('[data-profile-name]').forEach(function (el) {
      el.textContent = profile.name;
    });
  }

  async function publish(profile) {
    if (!api || !api.available || !api.profilePublish) return;
    try {
      await api.profilePublish(profile || current());
    } catch (err) {
      /* A read-only or non-Git workspace must not block profile saving. */
    }
  }

  function fillSettings() {
    var profile = current();
    var name = document.getElementById('settings-profile-name');
    var email = document.getElementById('settings-profile-email');
    var initials = document.getElementById('settings-profile-initials');
    var color = document.getElementById('settings-profile-color');
    var preview = document.getElementById('settings-profile-preview');
    if (name) name.value = profile.name === '未标注' ? '' : profile.name;
    if (email) email.value = profile.email;
    if (initials) initials.value = profile.initials === '?' ? '' : profile.initials;
    if (color) color.value = /^#[0-9a-fA-F]{6}$/.test(profile.color) ? profile.color : '#61afef';
    if (preview) preview.innerHTML = avatarHtml(profile);
  }

  async function saveFromSettings() {
    var nameEl = document.getElementById('settings-profile-name');
    var emailEl = document.getElementById('settings-profile-email');
    var initialsEl = document.getElementById('settings-profile-initials');
    var colorEl = document.getElementById('settings-profile-color');
    var name = nameEl ? nameEl.value.trim() : '';
    if (!name) {
      if (window.SF.toast) window.SF.toast('请填写名字');
      return null;
    }
    var previous = current();
    var profile = {
      id: previous.id || '',
      name: name,
      email: emailEl ? emailEl.value.trim() : '',
      initials: initialsEl ? initialsEl.value.trim() : '',
      color: colorEl ? colorEl.value : '',
      createdAt: previous.createdAt || Date.now()
    };
    profile = normalize(profile);
    try {
      currentProfile = normalize(await api.profileSet(profile));
      await publish(currentProfile);
      updateBindings();
      fillSettings();
      if (window.SF.toast) window.SF.toast('用户资料已保存');
      return currentProfile;
    } catch (err) {
      if (window.SF.toast) window.SF.toast('保存用户资料失败：' + (err && err.message ? err.message : err));
      return null;
    }
  }

  function bindSettingsPreview() {
    ['settings-profile-name', 'settings-profile-initials', 'settings-profile-color'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', function () {
        var preview = document.getElementById('settings-profile-preview');
        if (!preview) return;
        var name = (document.getElementById('settings-profile-name') || {}).value || '';
        var initials = (document.getElementById('settings-profile-initials') || {}).value || '';
        var color = (document.getElementById('settings-profile-color') || {}).value || '#61afef';
        preview.innerHTML = avatarHtml({
          name: name || '未标注',
          initials: initials || initialsOf(name || '未标注'),
          color: color
        });
      });
    });
  }

  document.addEventListener('DOMContentLoaded', bindSettingsPreview);
  var ready = load();

  return {
    ready: ready,
    load: load,
    current: current,
    authorFields: authorFields,
    stamp: stamp,
    touch: touch,
    avatarHtml: avatarHtml,
    initialsOf: initialsOf,
    fillSettings: fillSettings,
    saveFromSettings: saveFromSettings,
    publish: publish,
    updateBindings: updateBindings
  };
})();
