"""One SSH request. JSON on stdin, JSON on stdout. No files installed."""
import sys, os, json, re, subprocess, fnmatch

req=json.load(sys.stdin)
base=os.path.realpath(req["directory"])
os.chdir(base)
args=req.get("args") or {}
action=req["operation"]

def inventory():
    excluded={".git",".svn",".hg","node_modules",".digwriter","__pycache__"}
    for directory,dirs,files in os.walk(".",followlinks=False):
        dirs[:]=sorted(n for n in dirs if n not in excluded and not os.path.islink(os.path.join(directory,n)))
        for name in sorted(files):
            rel=os.path.relpath(os.path.join(directory,name))
            if os.path.islink(rel) or not os.path.isfile(rel):continue
            yield rel

def search():
    q=args["query"]
    mode=args.get("mode")
    matcher=re.compile(q if mode=="regex" else r"(?<!\w)"+re.escape(q)+r"(?!\w)" if mode=="symbol" else re.escape(q.split()[0]),re.I)
    terms=[s.lower() for s in q.split()] if mode not in ("regex","symbol") else []
    limit=max(1,int(args.get("limit") or 200))
    offset=int(args.get("offset") or 0)
    files=[]
    total=scanned=skipped=0
    for rel in inventory():
        if args.get("filter") and not fnmatch.fnmatch(rel,"*"+args["filter"]+"*"):continue
        hits=[]
        try:
            with open(rel,"rb") as f:
                if b"\0" in f.read(4096):continue
                f.seek(0)
                scanned+=1
                for i,raw in enumerate(f,1):
                    line=raw.decode("utf-8","replace").rstrip("\r\n")
                    if not all(k in line.lower() for k in terms):continue
                    m=matcher.search(line)
                    if not m:continue
                    if offset>0:
                        offset-=1
                        continue
                    p=max(0,m.start()-72)
                    u16=lambda s:len(s.encode('utf-16-le'))//2
                    hits.append(dict(line=i,text=line[p:m.end()+144],column=u16(line[:m.start()]),mark=u16(line[p:m.start()]),width=u16(m.group())))
                    total+=1
                    if total>=limit:break
        except OSError:skipped+=1
        if hits:files.append(dict(path=rel,name=os.path.basename(rel),matches=hits))
        if total>=limit:break
    return dict(files=files,total=total,filesScanned=scanned,skippedFiles=skipped,truncated=total>=limit)

def git(*argv,**kw):
    proc=subprocess.run(["git","--no-pager","--literal-pathspecs","-c","core.fsmonitor=false"]+list(argv),
        env=dict(os.environ,GIT_TERMINAL_PROMPT="0",GIT_OPTIONAL_LOCKS="0"),
        stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    if proc.returncode:
        if kw.get('optional'):return ''
        raise ValueError(proc.stderr.decode('utf8','replace').strip() or 'Git command failed')
    return proc.stdout.decode('utf8','replace').rstrip('\n')

def name(path):
    if not path or path.startswith('/') or ".." in path.split('/') or '\0' in path:raise ValueError("Invalid relative path")
    return path

def git_request():
    root=git('rev-parse','--show-toplevel',optional=True)
    if action=='git_line_hunks':
        if not root:return []
        target=name(args['path'])
        patch=git('diff','--no-color','--no-ext-diff','--no-textconv','--no-renames','--unified=0','HEAD','--',target,optional=True)
        if not patch:
            status=git('status','--porcelain=v1','--untracked-files=normal','--',target,optional=True)
            if status.startswith(('??','A')):return [[1,0,4294967295]]
        return [[int(start),int(old or 1),int(new or 1)] for old,start,new in
            re.findall(r'^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@',patch,re.M)]
    if action=='git_repo_info':
        if not root:return dict(isRepo=False)
        upstream=git('rev-parse','--abbrev-ref','@{u}',optional=True)
        ahead,behind=git('rev-list','--left-right','--count','HEAD...@{u}').split() if upstream else (0,0)
        head=git('rev-parse','--verify','HEAD',optional=True)
        branch=git('symbolic-ref','--short','-q','HEAD',optional=True)
        return dict(isRepo=True,root=root,workspace=base,branch=branch or 'HEAD',head=head,
            detached=not branch,upstream=upstream,ahead=int(ahead),behind=int(behind),remotes=git('remote').splitlines())
    if not root or args.get("root")!=root or args.get("workspace")!=base:raise ValueError("Repository changed. Refresh before continuing.")
    if base!=root and not args.get("includeParent") and action not in ('git_status','git_diff','git_log','git_show','git_stage','git_commit'):
        raise ValueError("请先确认操作上级 Git 仓库")
    prefix='' if args.get('includeParent') else os.path.relpath(base,root)
    os.chdir(root)
    def scoped(p):
        p=name(p)
        if prefix not in ('','.','..') and not p.startswith(prefix+'/'):raise ValueError('Path outside opened directory')
        return p
    if action=='git_status':
        entries=iter(git('status','--porcelain=v1','--no-renames','-z','--untracked-files=all','--',prefix or '.').split('\0'))
        return [dict(path=s[3:],origPath='',index=s[0],worktree=s[1],staged=s[0] not in ' ?',
            untracked=s[:2]=='??',conflict='U' in s[:2] or s[:2] in ('AA','DD')) for s in entries if len(s)>3]
    if action=='git_clean_check':return not git('status','--porcelain')
    if action=='git_log':
        if not git('rev-parse','--verify','HEAD',optional=True):return []
        lines=git('log','-80','--format=%H%x00%h%x00%P%x00%an%x00%ae%x00%at%x00%s%x00%D',
            *(['--all'] if args.get('all') else []),'--',prefix or '.')
        out=[]
        for line in lines.splitlines():
            h,short,parents,author,email,time,subject,refs=line.split('\0')
            out.append(dict(hash=h,short=short,parents=parents.split(),author=author,initials=author[:2],email=email,time=int(time),subject=subject,refs=refs.split(', ') if refs else []))
        return out
    if action=='git_branches':
        out=[]
        for line in git('for-each-ref','--format=%(refname:short)%00%(HEAD)%00%(upstream:short)%00%(objectname:short)%00%(refname)','refs/heads','refs/remotes').splitlines():
            n,c,u,h,r=line.split('\0')
            out.append(dict(name=n,current=c=='*',remote=r.startswith('refs/remotes/'),upstream=u,short=h))
        return out
    if action=='git_stash_list':
        return [dict(selector=x[0],message=x[1],date=x[2]) for x in (s.split('\0') for s in git('stash','list','--format=%gd%x00%gs%x00%at').splitlines())]
    if action=='git_diff':return git('diff','--no-ext-diff','--no-textconv',*(['--cached'] if args.get('staged') else []),'--',scoped(args['path']))
    if action=='git_show':
        if not re.fullmatch(r'[0-9a-f]{7,64}',args['commit']):raise ValueError('Invalid commit')
        return git('show','--no-ext-diff','--no-textconv',args['commit'],'--',scoped(args['path']) if args.get('path') else prefix or '.')
    if action=='git_stage':
        files=[scoped(p) for p in args['paths']]
        if not files:raise ValueError('No files')
        return git('add' if args['staged'] else 'reset','--',*files)
    if action=='git_commit':
        files=[scoped(p) for p in args['files']]
        if not files or not args['message'].strip():raise ValueError('No files or message')
        opts=[]
        for field in ('name','email'):
            if args.get(field):opts.extend(['-c','user.'+field+'='+args[field]])
        git(*opts,'commit','-m',args['message'],'--',*files)
        return dict(hash=git('rev-parse','HEAD'),short=git('rev-parse','--short','HEAD'),subject=git('log','-1','--format=%s'))
    if action=='git_fetch':return git('fetch')
    if action=='git_pull':return git('pull','--ff-only')
    if action=='git_push':return git('push')
    if action=='git_conflict_state':return None
    raise ValueError("该远程 Git 操作请在工作区终端中执行")

try:
    if action=="hdl":answer=[p for p in inventory() if p.lower().endswith(('.sv','.svh','.v','.vh'))]
    elif action=="files":answer=list(inventory())
    elif action=="search":answer=search()
    elif action.startswith("git_"):answer=git_request()
    else:raise ValueError("Unknown operation")
    print(json.dumps(dict(result=answer),ensure_ascii=True))
except Exception as e:
    print(json.dumps(dict(error=str(e)),ensure_ascii=True))
