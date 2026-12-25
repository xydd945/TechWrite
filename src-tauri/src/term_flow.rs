//! One acknowledged batch per PTY (plus up to three short interactive packets). Interactive bytes go out immediately. While
//! the parser is busy, reads coalesce in a bounded window without a timer.
//! Local readers can block on capacity, the SSH reader yields to Tokio.
//! No AppHandle, terminal text or shell input survives stream shutdown.
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Serialize;
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Condvar, Mutex},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Notify;

const BATCH: usize = 32 * 1024;
const HIGH: usize = 512 * 1024;
const LOW: usize = HIGH / 2;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Frame {
    pub session_id: String,
    pub term_id: String,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub offset: Option<u64>,
}

#[derive(Default)]
struct Buffer {
    bytes: VecDeque<u8>,
    delivered: u64,
    immediate: u8,
    outstanding: bool,
    exit: Option<Option<i32>>,
    closed: bool,
}

#[derive(Debug, PartialEq)]
enum Next {
    Data(Vec<u8>, u64),
    Echo(Vec<u8>),
    Exit(Option<i32>),
    Wait,
}

impl Buffer {
    fn next(&mut self) -> Next {
        if self.closed || self.outstanding {
            return Next::Wait;
        }
        if !self.bytes.is_empty() {
            let len = self.bytes.len().min(BATCH);
            let chunk = self.bytes.drain(..len).collect();
            self.outstanding = true;
            self.delivered += len as u64;
            return Next::Data(chunk, self.delivered);
        }
        if let Some(code) = self.exit.take() {
            self.closed = true;
            return Next::Exit(code);
        }
        Next::Wait
    }

    fn ack(&mut self, offset: u64) -> Next {
        if self.closed || !self.outstanding || self.delivered != offset {
            return Next::Wait;
        }
        self.outstanding = false;
        self.next()
    }
}

#[derive(Default)]
pub(crate) struct Stream {
    buf: Mutex<Buffer>,
    local: Condvar,
    remote: Notify,
}

impl Stream {
    fn push(&self, bytes: Option<&[u8]>, code: Option<i32>) -> (Next, bool) {
        let mut q = self.buf.lock().unwrap();
        if q.closed || q.exit.is_some() {
            return (Next::Wait, false);
        }
        if let Some(bytes) = bytes {
            // Avoid a parser round trip between the local console echo
            // and the interactive program's response. The fourth fragment
            // always requires an ack, even if every packet is one byte.
            if !q.outstanding && !bytes.is_empty() && bytes.len() < 512 && q.immediate < 3 {
                q.immediate += 1;
                q.delivered += bytes.len() as u64;
                return (Next::Echo(bytes.to_vec()), false);
            }
            q.bytes.extend(bytes);
        } else {
            q.exit = Some(code);
        }
        let next = q.next();
        (next, q.bytes.len() >= HIGH)
    }

    fn resume(&self) {
        self.local.notify_one();
        self.remote.notify_one();
    }

    fn ack(&self, offset: u64) -> Next {
        let mut q = self.buf.lock().unwrap();
        let next = q.ack(offset);
        if !q.outstanding {
            q.immediate = 0;
        }
        if q.bytes.len() <= LOW {
            self.resume();
        }
        next
    }

    fn cancel(&self) {
        let mut q = self.buf.lock().unwrap();
        q.closed = true;
        q.bytes.clear();
        self.resume();
    }

    pub fn capacity_blocking(&self) {
        let mut q = self.buf.lock().unwrap();
        while !q.closed && q.bytes.len() > LOW {
            q = self.local.wait(q).unwrap();
        }
    }

    pub async fn capacity(&self) {
        loop {
            // A stream has exactly one producer. Notify stores one permit
            // even if the acknowledgement precedes this wait.
            if self.buf.lock().unwrap().bytes.len() <= LOW {
                return;
            }
            self.remote.notified().await;
        }
    }
}

type Key = (String, String);
#[derive(Default)]
pub(crate) struct Streams(Mutex<HashMap<Key, Arc<Stream>>>);

impl Streams {
    pub(crate) fn clear(&self, session: &str, term: Option<&str>) {
        let mut all = self.0.lock().unwrap();
        all.retain(|(s, t), stream| {
            if session == s && term.is_none_or(|id| id == t) {
                stream.cancel();
                return false;
            }
            true
        });
    }

    fn dispatch(&self, app: &AppHandle, key: Key, stream: &Arc<Stream>, next: Next) {
        let (kind, data, code, offset) = match next {
            Next::Wait => return,
            Next::Echo(bytes) => ("data", Some(B64.encode(bytes)), None, None),
            Next::Data(bytes, offset) => ("data", Some(B64.encode(bytes)), None, Some(offset)),
            Next::Exit(code) => ("exit", None, code, None),
        };
        let event = if key.0.is_empty() {
            crate::local_term::EVENT_LOCAL_TERM
        } else {
            crate::remote::EVENT_REMOTE_TERM
        };
        let frame = Frame {
            session_id: key.0.clone(),
            term_id: key.1.clone(),
            kind,
            data,
            code,
            offset,
        };
        let result = app.emit(event, frame);
        if result.is_err() || kind == "exit" {
            let mut all = self.0.lock().unwrap();
            if all.get(&key).is_some_and(|open| Arc::ptr_eq(open, stream)) {
                all.remove(&key);
            }
            stream.cancel();
        }
        if let Err(err) = result {
            crate::log_line(&format!("{event} 输出中止，事件无法送达：{err}"));
        }
    }
}

// The local reader owns its stream. No lookups, base64 conversion or
// per-read string allocation on the busy path.
pub(crate) fn local_output(app: AppHandle) -> crate::local_term::TermSink {
    let slot = std::sync::OnceLock::new();
    Arc::new(move |term, bytes, code| {
        let (key, stream) = slot.get_or_init(|| {
            let key = (String::new(), term.to_owned());
            let stream = Arc::new(Stream::default());
            app.state::<Streams>()
                .0
                .lock()
                .unwrap()
                .insert(key.clone(), stream.clone());
            (key, stream)
        });
        let (next, full) = stream.push(bytes, code);
        if next != Next::Wait {
            app.state::<Streams>()
                .dispatch(&app, key.clone(), stream, next);
        }
        if full {
            stream.capacity_blocking();
        }
    })
}

// None data is EOF, including exits where an OS code isn't available.
pub(crate) fn deliver(
    app: &AppHandle,
    session: &str,
    term: String,
    data: Option<String>,
    code: Option<i32>,
) -> Option<Arc<Stream>> {
    let bytes = match data.map(|s| B64.decode(s)).transpose() {
        Ok(bytes) => bytes,
        Err(_) => {
            crate::log_line("终端收到无效编码的输出");
            return None;
        }
    };
    deliver_raw(app, session, term, bytes.as_deref(), code)
}

pub(crate) fn deliver_raw(
    app: &AppHandle,
    session: &str,
    term: String,
    bytes: Option<&[u8]>,
    code: Option<i32>,
) -> Option<Arc<Stream>> {
    let state = app.state::<Streams>();
    let key = (session.to_owned(), term);
    let stream = state
        .0
        .lock()
        .unwrap()
        .entry(key.clone())
        .or_default()
        .clone();
    let (next, full) = stream.push(bytes, code);
    state.dispatch(app, key, &stream, next);
    full.then_some(stream)
}

// The cursor makes a retry idempotent. Offset zero cancels a pane that
// vanished between the native open operation and its first notification.
#[tauri::command]
pub async fn term_output_ack(app: AppHandle, session_id: String, term_id: String, offset: u64) {
    let state = app.state::<Streams>();
    if offset == 0 {
        state.clear(&session_id, Some(&term_id));
        return;
    }
    let key = (session_id, term_id);
    let live = state.0.lock().unwrap().get(&key).cloned();
    if let Some(stream) = live {
        state.dispatch(&app, key, &stream, stream.ack(offset));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_echo_is_immediate_but_bursts_and_exit_are_ordered() {
        let stream = Stream::default();
        for byte in [27, 91, 54] {
            assert_eq!(
                stream.push(Some(&[byte]), None),
                (Next::Echo(vec![byte]), false)
            );
        }
        assert_eq!(
            stream.push(Some(b"n"), None),
            (Next::Data(vec![110], 4), false)
        );
        assert_eq!(stream.push(Some(b"[6n"), None).0, Next::Wait);
        let chunk = "数据".repeat(9000).into_bytes();
        stream.push(Some(&chunk), None);
        assert_eq!(stream.push(None, Some(9)).0, Next::Wait);
        assert_eq!(stream.ack(42), Next::Wait);
        let Next::Data(mut bytes, n) = stream.ack(4) else {
            panic!()
        };
        assert_eq!(bytes.len(), BATCH);
        assert_eq!(stream.ack(4), Next::Wait);
        let Next::Data(tail, end) = stream.ack(n) else {
            panic!()
        };
        bytes.extend(tail);
        assert_eq!(bytes, [b"[6n".as_slice(), &chunk].concat());
        assert_eq!(stream.ack(end), Next::Exit(Some(9)));
        assert_eq!(stream.ack(end), Next::Wait);
    }

    #[tokio::test]
    async fn pressure_releases_on_ack_or_close_and_is_per_session() {
        use std::time::Duration;
        let state = Streams::default();
        let a = Arc::new(Stream::default());
        let b = Arc::new(Stream::default());
        for (key, item) in [("a", &a), ("b", &b)] {
            state
                .0
                .lock()
                .unwrap()
                .insert((key.into(), "t".into()), item.clone());
            assert!(item.push(Some(&vec![42; HIGH + BATCH]), None).1);
        }
        assert!(tokio::time::timeout(Duration::from_millis(2), a.capacity())
            .await
            .is_err());
        let reader = b.clone();
        let done = tokio::task::spawn_blocking(move || reader.capacity_blocking());
        for n in 1..=HIGH / BATCH / 2 {
            a.ack((n * BATCH) as u64);
        }
        tokio::time::timeout(Duration::from_secs(1), a.capacity())
            .await
            .unwrap();
        assert!(!done.is_finished());
        state.clear("b", None);
        tokio::time::timeout(Duration::from_secs(1), done)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(state.0.lock().unwrap().len(), 1);
        assert_eq!(b.push(Some(b"ignored"), None), (Next::Wait, false));
    }
}
