"""Disposable, local-only SFTP namespace. There is no shell or disk-backed file."""
import base64,hashlib,json,os,posixpath as p,secrets,socket,stat,sys,threading
import paramiko as ssh
from paramiko import SFTP_OK as ok, SFTP_NO_SUCH_FILE as missing, SFTP_FAILURE as fail, SFTP_PERMISSION_DENIED as denied
key=ssh.ECDSAKey.generate()
secret=secrets.token_urlsafe(26)
root='/lab'
data={'/lab':None,'/lab/upload':None,'/lab/reference':None,'/lab/reference/pin.txt':bytearray(b'do not touch')}
links={'/lab/link':'/protected'}
events=[]
def attrs(name):
    a=ssh.SFTPAttributes()
    a.st_mtime=a.st_atime=1760000000
    a.st_uid=a.st_gid=1000
    a.filename=p.basename(name)
    if name in links:
        a.st_mode=stat.S_IFLNK|0o777;a.st_size=len(links[name]);return a
    if name not in data:return missing
    f=data[name]
    a.st_mode=(stat.S_IFDIR|0o750) if f is None else (stat.S_IFREG|0o600)
    a.st_size=len(f) if f is not None else 0
    return a
class Peer(ssh.ServerInterface):
    def get_allowed_auths(self,username):return 'password'
    def check_auth_password(self,username,password):
        return ssh.AUTH_SUCCESSFUL if username=='atlas' and secrets.compare_digest(secret,password) else ssh.AUTH_FAILED
    def check_channel_request(self,kind,chanid):
        return ssh.OPEN_SUCCEEDED if kind=='session' else ssh.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED
class Handle(ssh.SFTPHandle):
    def __init__(self,path,flags):
        super().__init__(flags)
        self.path=path
    def stat(self):return attrs(self.path)
    def read(self,offset,length):
        return bytes(data[self.path][offset:offset+length])
    def write(self,offset,b):
        target=data[self.path]
        if len(target)!=offset:return fail
        target.extend(b);return ok
class Files(ssh.SFTPServerInterface):
    def canonicalize(self,path):
        return p.normpath(p.join(root,path))
    def stat(self,path):return attrs(self.canonicalize(path))
    lstat=stat
    def list_folder(self,path):
        path=self.canonicalize(path)
        if path not in data:return missing
        return [attrs(n) for n in sorted([*data,*links]) if p.dirname(n)==path]
    def open(self,path,flags,attr):
        if flags&os.O_CREAT:
            if path in data or path in links or p.dirname(path) not in data:return denied
            data[path]=bytearray()
        elif path not in data:return missing
        if data[path] is None:return fail
        return Handle(path,flags)
    def chattr(self,path,attrs):return ok if path in data else missing
    def mkdir(self,path,attr):
        if path in data or p.dirname(path) not in data:return fail
        data[path]=None;events.append(['mkdir',path]);return ok
    def rmdir(self,path):
        if not path.startswith('/lab/upload/'):return denied
        if path not in data:return missing
        if data[path] is not None or self.list_folder(path):return fail
        del data[path];events.append(['rmdir',path]);return ok
    def remove(self,path):
        if not path.startswith('/lab/upload/'):return denied
        if path not in data:return missing
        if data[path] is None:return fail
        del data[path];events.append(['remove',path]);return ok
    def rename(self,src,dst):
        if not (src.startswith('/lab/upload/') and dst.startswith('/lab/upload/')):return denied
        if src not in data:return missing
        if dst in data:return fail
        for name in list(data):
            if name==src or name.startswith(src+'/'):
                data[dst+name[len(src):]]=data.pop(name)
        events.append(['rename',dst]);return ok
server=socket.socket()
server.bind(('127.0.0.1',0));server.listen(4)
def serve():
    while True:
        try:c,_=server.accept()
        except OSError:return
        t=ssh.Transport(c);t.add_server_key(key)
        t.set_subsystem_handler('sftp',ssh.SFTPServer,Files)
        try:t.start_server(server=Peer())
        except (EOFError,ssh.SSHException):t.close()
threading.Thread(target=serve,daemon=True).start()
fp='SHA256:'+base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode().rstrip('=')
print(json.dumps({'fingerprint':fp,'port':server.getsockname()[1],'secret':secret}),flush=True)
for s in sys.stdin:
    if s.strip()=='dump':
        print(json.dumps({'items':{k:None if v is None else [len(v),hashlib.sha256(v).hexdigest()] for k,v in data.items()},
            'events':events}),flush=True)
    else:break
server.close()
