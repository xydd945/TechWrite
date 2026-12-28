/* Tauri backend bridge. */
window.SF = window.SF || {};
window.SF.api = (function () {
  'use strict';

  var core = window.__TAURI__ && window.__TAURI__.core;
  var available = !!(core && core.invoke);

  function invoke(command, args, options) {
    if (!available) return Promise.reject(new Error('Tauri 后端不可用'));
    return core.invoke(command, args || {}, options);
  }

  function referenceCommand(command, args) {
    return invoke(command, {...args, root:window.SF.refs?.workspaceRoot?.() || null});
  }

  function gitCommand(command,args) {
    if(window.SF.remoteWorkspace?.primary())return window.SF.remoteWorkspace.git(command,args);
    const target=window.SF.git?.target?.();
    if(!target||target.remoteId) return Promise.reject(new Error('请先刷新 Git 面板'));
    return invoke(command,{...args,target});
  }

  function patchText(value) {
    if (typeof value==='string') return value;
    const bytes=Array.isArray(value)?Uint8Array.from(value):value;
    return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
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
    workspaceSnapshot: function (graph) { return invoke('workspace_snapshot', { graph: !!graph }); },
    readGraph: function (path) { return invoke('read_graph_file', { path: path }); },
    saveGraph: function (path, content, expected) { return invoke('save_workspace_graph', { path: path, content: content, expected: expected }); },
    workspaceStamps: function (paths) { return invoke('workspace_stamps', {paths:paths}); },
    workspaceReadBatch: function (paths) { return invoke('workspace_read_batch', {paths:paths}); },
    setWorkspace: function (path,withEntries=false) { return invoke('set_workspace', withEntries?{path,withEntries}:{path}); },
    refsBootstrap: function () { return referenceCommand('refs_bootstrap'); },
    refsList: function (query, collectionId, libraryId) {
      return referenceCommand('refs_list', {
        query: query || '',
        collectionId: collectionId || '',
        libraryId: libraryId || ''
      });
    },
    refsUpsert: function (item) { return referenceCommand('refs_upsert', { item: item }); },
    refsDelete: function (id) { return referenceCommand('refs_delete', { id: id }); },
    refsCollections: function () { return referenceCommand('refs_collections'); },
    refsLibraries: function () { return referenceCommand('refs_libraries'); },
    refsLibraryCreate: function (name) { return referenceCommand('refs_library_create', { name: name }); },
    refsLibraryRename: function (id, name) { return referenceCommand('refs_library_rename', { id: id, name: name }); },
    refsLibraryDelete: function (id) { return referenceCommand('refs_library_delete', { id: id }); },
    refsRemoveCitations: function (key) { return referenceCommand('refs_remove_citations', { key: key }); },
    listDir: async function (path) {
      const data=await invoke('list_dir',{path,compact:true});
      return window.SF.api.directoryEntries(data);
    },
    directoryEntries: function(data){
      if (Array.isArray(data)) return data; // A previous desktop process.
      const {prefix,rows}=data;
      if (typeof prefix!=='string' || !prefix || !Array.isArray(rows)) throw Error('目录数据无效');
      return rows.map(([name,ext,is_dir,mtime])=>({name,path:prefix+name,is_dir,ext,mtime}));
    },
    readDoc: function (path) { return invoke('read_doc', { path: path }); },
    writeDoc: function (path, content, expected, keepExternal) {
      return invoke('write_doc', { path: path, content: content, expected: expected, keepExternal: !!keepExternal });
    },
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
    readOptionalText: function (path) { return invoke('read_text_file', { path: path, missingOk: true }); },
    createTextFile: function (path, content) {
      return invoke('write_text_file', { path: path, content: content, createOnly: true });
    },
    writeTextFile: function (path, content) { return invoke('write_text_file', { path: path, content: content }); },
    writeBinaryFile: function (path, data) { return invoke('write_binary_file', { path: path, data: data }); },
    renamePath: function (path,newName,includeSidecars=false) { return invoke('rename_path',{path,newName,includeSidecars}); },
    deletePath: function (path) { return invoke('delete_path', { path: path }); },
    beginFileImport(dir,name,size) {return invoke('begin_file_import',{dir,name,size});},
    appendFileImport(id,offset,buffer) {
      return invoke('append_file_import',buffer,{headers:{'x-dw-import':id,'x-dw-offset':String(offset)}});
    },
    finishFileImport(id) {return invoke('finish_file_import',{id});},
    abortFileImport(id) {return invoke('abort_file_import',{id});},
    importFileBytes: function (dir, name, data) {
      return invoke('import_file_bytes', { dir: dir, name: name, data: data });
    },
    openUrl: function (url) { return invoke('open_url', { url: url }); },
    openPath: function (path) { return invoke('open_path', { path: path }); },
    pickFolder: function () { return invoke('pick_folder'); },
    pickImage: function () { return invoke('pick_image'); },
    gitRepoInfo: function () { return window.SF.remoteWorkspace?.primary()?window.SF.remoteWorkspace.git('git_repo_info'):invoke('git_repo_info'); },
    gitStatus: function () { return gitCommand('git_status'); },
    gitStage: function (paths, staged) { return gitCommand('git_stage', { paths: paths, staged: staged }); },
    gitCommit: function (files, message, name, email) {
      return gitCommand('git_commit', { files: files, message: message, name: name, email: email });
    },
    gitDiff: function (path, staged) { return gitCommand('git_diff', { path: path, staged: staged }).then(patchText); },
    gitShow: function (commit, path) { return gitCommand('git_show', { commit: commit, path: path || null }).then(patchText); },
    gitLog: function (limit, all) { return gitCommand('git_log', { limit: limit, all: all }); },
    gitBranches: function () { return gitCommand('git_branches'); },
    gitCheckoutCommit: function (commit) { return gitCommand('git_checkout_commit', { commit: commit }); },
    gitSwitchBranch: function (branch) { return gitCommand('git_switch_branch', { branch: branch }); },
    gitFetch: function () { return gitCommand('git_fetch'); },
    gitPull: function () { return gitCommand('git_pull'); },
    gitPush: function () { return gitCommand('git_push'); },
    gitStashList: function () { return gitCommand('git_stash_list'); },
    gitStashPush: function (message) { return gitCommand('git_stash_push', { message: message }); },
    gitStashApply: function (selector, pop) {
      return gitCommand('git_stash_apply', { selector: selector, pop: !!pop });
    },
    gitStashDrop: function (selector) { return gitCommand('git_stash_drop', { selector: selector }); },
    gitFileAuthor: function (path) { return invoke('git_file_author', { path: path }); },
    gitCleanCheck: function () { return gitCommand('git_clean_check'); },
    gitConflictState: function () { return gitCommand('git_conflict_state'); },
    gitConflictResolve: function (path, strategy) { return gitCommand('git_conflict_resolve', { path: path, strategy: strategy }); },
    gitConflictContinue: function () { return gitCommand('git_conflict_continue'); },
    gitConflictAbort: function () { return gitCommand('git_conflict_abort'); },
    profileGet: function () { return invoke('profile_get'); },
    profileSet: function (profile) { return invoke('profile_set', { profile: profile }); },
    profilePublish: function (profile) { return invoke('profile_publish', { profile: profile }); },
    profileUsers: function () { return invoke('profile_users'); },
    sshProfileList: function () { return invoke('ssh_profile_list'); },
    sshProfileSave: function (profile) { return invoke('ssh_profile_save', { profile: profile }); },
    sshProfileDelete: function (id) { return invoke('ssh_profile_delete', { id: id }); },
    sshCredentialStatus: function (request) { return invoke('ssh_credential_status', { request: request }); },
    sshForgetCredential: function (request) { return invoke('ssh_forget_credential', { request: request }); },
    sshConnect: function (request) { return invoke('ssh_connect', { request: request }); },
    sshDisconnect: function (sessionId) { return invoke('ssh_disconnect', { sessionId: sessionId }); },
    sshListDir: function (sessionId, path) {
      return invoke('ssh_list_dir', { sessionId: sessionId, path: path });
    },
    sshReadFile: function (sessionId, path) {
      return invoke('ssh_read_file', { sessionId: sessionId, path: path });
    },
    sshWriteFile: function (sessionId, path, content, baseMtime, baseSize, force, revision) {
      return invoke('ssh_write_file', {
        sessionId: sessionId, path: path, content: content,
        baseMtime: baseMtime, baseSize: baseSize, force: !!force, revision: revision || null
      });
    },
    sshDownload: function (sessionId, remotePath, localDir) {
      return invoke('ssh_download', {
        sessionId: sessionId, remotePath: remotePath, localDir: localDir
      });
    },
    sshUpload: function (sessionId, localPath, remotePath) {
      return invoke('ssh_upload', {
        sessionId: sessionId, localPath: localPath, remotePath: remotePath
      });
    },
    sshUploadBytes: function (sessionId, fileName, dataBase64, remotePath) {
      return invoke('ssh_upload_bytes', {
        sessionId: sessionId, fileName: fileName, data: dataBase64, remotePath: remotePath
      });
    },
    /* Remote-SSH：连接后由远端 digwriter-server 提供工作区文件/exec 能力。
       参数命名与 spec §4 一致；fs.read/write 的 content 为 base64（remote-proto 契约）。 */
    remoteConnect: function (request) { return invoke('remote_connect', { request: request }); },
    remoteDisconnect: function (sessionId) {
      return invoke('remote_disconnect', { sessionId: sessionId });
    },
    remoteFsStat: function (sessionId, path) {
      return invoke('remote_fs_stat', { sessionId: sessionId, path: path });
    },
    remoteFsList: function (sessionId, path) {
      return invoke('remote_fs_list', { sessionId: sessionId, path: path });
    },
    remoteFsRead: function (sessionId, path) {
      return invoke('remote_fs_read', { sessionId: sessionId, path: path });
    },
    remoteFsWrite: function (sessionId, path, content, baseMtime, baseSize, force) {
      return invoke('remote_fs_write', {
        sessionId: sessionId, path: path, content: content,
        baseMtime: baseMtime, baseSize: baseSize, force: !!force
      });
    },
    remoteFsMkdir: function (sessionId, path) {
      return invoke('remote_fs_mkdir', { sessionId: sessionId, path: path });
    },
    remoteFsRename: function (sessionId, from, to) {
      return invoke('remote_fs_rename', { sessionId: sessionId, from: from, to: to });
    },
    remoteFsRemove: function (sessionId, path, recursive) {
      return invoke('remote_fs_remove', {
        sessionId: sessionId, path: path, recursive: !!recursive
      });
    },
    remoteExec: function (sessionId, command, maxBytes) {
      return invoke('remote_exec', {
        sessionId: sessionId, command: command, maxBytes: maxBytes
      });
    },
    /* Remote-SSH 终端：data 均为 base64（term/open 由服务端分配 termId）。 */
    termOutputAck: function (sessionId, termId, offset) {
      return invoke('term_output_ack', { sessionId: sessionId || '', termId: termId, offset: offset });
    },
    remoteTermOpen: function (sessionId, cols, rows, shell, direct, x11) {
      return invoke('remote_term_open', {
        sessionId: sessionId, cols: cols, rows: rows, shell: shell || null, direct: !!direct, x11: !!direct && x11 === true
      });
    },
    remoteTermWrite: function (sessionId, termId, data) {
      return invoke('remote_term_write', {
        sessionId: sessionId, termId: termId, data: data
      });
    },
    remoteTermResize: function (sessionId, termId, cols, rows) {
      return invoke('remote_term_resize', {
        sessionId: sessionId, termId: termId, cols: cols, rows: rows
      });
    },
    remoteTermClose: function (sessionId, termId) {
      return invoke('remote_term_close', { sessionId: sessionId, termId: termId });
    },
    /* 本地终端（cmd / PowerShell，ConPTY）：data 均为 base64；输出经 `local-term` 事件送达。
       shell 只接受 "cmd" / "powershell"（后端白名单），缺省 powershell；cwd 缺省为后端用户目录。 */
    localTermOpen: function (cols, rows, shell, cwd) {
      return invoke('local_term_open', {
        cols: cols, rows: rows, shell: shell || null, cwd: cwd || null
      });
    },
    localTermWrite: function (termId, data) {
      return invoke('local_term_write', { termId: termId, data: data });
    },
    localTermResize: function (termId, cols, rows) {
      return invoke('local_term_resize', { termId: termId, cols: cols, rows: rows });
    },
    localTermClose: function (termId) {
      return invoke('local_term_close', { termId: termId });
    },
    /* 内置 X Server（终端 X11）：随盘 VcXsrv，启动后监听 127.0.0.1:6000（DISPLAY=:0）。 */
    xserverLocation: function (action) { return invoke('xserver_location',{action}); },
    xserverStart: function () { return invoke('xserver_start'); },
    xserverStop: function () { return invoke('xserver_stop'); },
    xserverStatus: function () { return invoke('xserver_status'); },
    xserverSetBackend: function (cmd, args, profile) {
      return invoke('xserver_set_backend', { cmd: cmd || null, args: args || null, profile: profile || null });
    },
    xserverDiagnose: function () { return invoke('xserver_diagnose'); },
    /* 端口转发：本地 127.0.0.1:localPort → 远端 remoteHost:remotePort（Rust 侧监听）。 */
    remoteForwardAdd: function (sessionId, localPort, remoteHost, remotePort) {
      return invoke('remote_forward_add', {
        sessionId: sessionId, localPort: localPort,
        remoteHost: remoteHost, remotePort: remotePort
      });
    },
    remoteForwardRemove: function (sessionId, ruleId) {
      return invoke('remote_forward_remove', { sessionId: sessionId, ruleId: ruleId });
    },
    remoteForwardList: function (sessionId) {
      return invoke('remote_forward_list', { sessionId: sessionId });
    },
    /* ⑥ 原生窗口标题（T1 最小方案：capabilities 已追加 core:window:allow-set-title）。
       __TAURI__.window 不可用 / 未授权时静默失败，不影响 document.title。 */
    setWindowTitle: function (title) {
      try {
        var win = window.__TAURI__ && window.__TAURI__.window;
        if (!win || !win.getCurrentWindow) return Promise.resolve(false);
        var p = win.getCurrentWindow().setTitle(String(title == null ? '' : title));
        return Promise.resolve(p).then(function () { return true; }).catch(function () { return false; });
      } catch (err) {
        return Promise.resolve(false);
      }
    }
  };
})();
