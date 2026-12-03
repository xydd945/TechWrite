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
    docSignature: function (path) { return invoke('doc_signature', { path: path }); },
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
    readTextFile: function (path) { return invoke('read_text_file', { path: path }); },
    writeTextFile: function (path, content) { return invoke('write_text_file', { path: path, content: content }); },
    writeBinaryFile: function (path, data) { return invoke('write_binary_file', { path: path, data: data }); },
    renamePath: function (path, newName) { return invoke('rename_path', { path: path, newName: newName }); },
    deletePath: function (path) { return invoke('delete_path', { path: path }); },
    importFileBytes: function (dir, name, data) {
      return invoke('import_file_bytes', { dir: dir, name: name, data: data });
    },
    openUrl: function (url) { return invoke('open_url', { url: url }); },
    openPath: function (path) { return invoke('open_path', { path: path }); },
    pickFolder: function () { return invoke('pick_folder'); },
    gitRepoInfo: function () { return invoke('git_repo_info'); },
    gitStatus: function () { return invoke('git_status'); },
    gitStage: function (paths, staged) { return invoke('git_stage', { paths: paths, staged: staged }); },
    gitCommit: function (files, message, name, email) {
      return invoke('git_commit', { files: files, message: message, name: name, email: email });
    },
    gitDiff: function (path, staged) { return invoke('git_diff', { path: path, staged: staged }); },
    gitShow: function (commit, path) { return invoke('git_show', { commit: commit, path: path || null }); },
    gitLog: function (limit, all) { return invoke('git_log', { limit: limit, all: all }); },
    gitBranches: function () { return invoke('git_branches'); },
    gitCheckoutCommit: function (commit) { return invoke('git_checkout_commit', { commit: commit }); },
    gitSwitchBranch: function (branch) { return invoke('git_switch_branch', { branch: branch }); },
    gitFetch: function () { return invoke('git_fetch'); },
    gitPull: function () { return invoke('git_pull'); },
    gitPush: function () { return invoke('git_push'); },
    gitStashList: function () { return invoke('git_stash_list'); },
    gitStashPush: function (message) { return invoke('git_stash_push', { message: message }); },
    gitStashApply: function (selector, pop) {
      return invoke('git_stash_apply', { selector: selector, pop: !!pop });
    },
    gitStashDrop: function (selector) { return invoke('git_stash_drop', { selector: selector }); },
    gitFileAuthor: function (path) { return invoke('git_file_author', { path: path }); },
    gitCleanCheck: function () { return invoke('git_clean_check'); },
    profileGet: function () { return invoke('profile_get'); },
    profileSet: function (profile) { return invoke('profile_set', { profile: profile }); },
    profilePublish: function (profile) { return invoke('profile_publish', { profile: profile }); },
    profileUsers: function () { return invoke('profile_users'); }
  };
})();
