/* Tauri backend bridge. */
window.SF = window.SF || {};
window.SF.api = (function () {
  'use strict';

  var core = window.__TAURI__ && window.__TAURI__.core;
  var available = !!(core && core.invoke);

  function invoke(command, args) {
    if (!available) return Promise.reject(new Error('Tauri 后端不可用'));
    return core.invoke(command, args || {});
  }

  function convertFileSrc(path) {
    if (core && core.convertFileSrc) return core.convertFileSrc(path);
    if (window.__TAURI__ && window.__TAURI__.convertFileSrc) return window.__TAURI__.convertFileSrc(path);
    return path;
  }

  return {
    available: available,
    invoke: invoke,
    convertFileSrc: convertFileSrc,
    workspaceRoot: function () { return invoke('workspace_root'); },
    setWorkspace: function (path) { return invoke('set_workspace', { path: path }); },
    refsBootstrap: function () { return invoke('refs_bootstrap'); },
    refsList: function (query, collectionId, libraryId) {
      return invoke('refs_list', {
        query: query || '',
        collectionId: collectionId || '',
        libraryId: libraryId || ''
      });
    },
    refsUpsert: function (item) { return invoke('refs_upsert', { item: item }); },
    refsDelete: function (id) { return invoke('refs_delete', { id: id }); },
    refsCollections: function () { return invoke('refs_collections'); },
    refsLibraries: function () { return invoke('refs_libraries'); },
    refsLibraryCreate: function (name) { return invoke('refs_library_create', { name: name }); },
    refsLibraryRename: function (id, name) { return invoke('refs_library_rename', { id: id, name: name }); },
    refsLibraryDelete: function (id) { return invoke('refs_library_delete', { id: id }); },
    refsRemoveCitations: function (key) { return invoke('refs_remove_citations', { key: key }); },
    listDir: function (path) { return invoke('list_dir', { path: path }); },
    readDoc: function (path) { return invoke('read_doc', { path: path }); },
    writeDoc: function (path, content) { return invoke('write_doc', { path: path, content: content }); },
    createDoc: function (dir, name) { return invoke('create_doc', { dir: dir, name: name }); },
    saveAsset: function (docPath, fileName, data) {
      return invoke('save_asset', { docPath: docPath, fileName: fileName, data: data });
    },
    readAsset: function (docPath, rel) { return invoke('read_asset', { docPath: docPath, rel: rel }); },
    exportHtml: function (docPath, html) { return invoke('export_html', { docPath: docPath, html: html }); },
    exportFile: function (dir, name, content) {
      return invoke('export_file', { dir: dir, name: name, content: content });
    },
    exportRegmapXlsx: function (dir, name, data) {
      return invoke('export_regmap_xlsx', { dir: dir, name: name, data: data });
    },
    renderMarkdown: function (markdown) {
      return invoke('render_markdown', { markdown: markdown });
    },
    appVersion: function () { return invoke('app_version'); },
    licenseStatus: function () { return invoke('license_status'); },
    licenseMachineId: function () { return invoke('license_machine_id'); },
    licenseImport: function (raw) { return invoke('license_import', { raw: raw }); },
    licenseRemove: function () { return invoke('license_remove'); },
    readTextFile: function (path) { return invoke('read_text_file', { path: path }); },
    openUrl: function (url) { return invoke('open_url', { url: url }); },
    openPath: function (path) { return invoke('open_path', { path: path }); },
    pickFolder: function () { return invoke('pick_folder'); }
  };
})();
