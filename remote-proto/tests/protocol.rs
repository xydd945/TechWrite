//! 协议 v1 端到端编解码测试：hello / request / response / error / notification
//! 以及 NDJSON 行流、单行上限、base64 与常量的契约。

use std::io::Cursor;

use remote_proto::*;

fn sample_hello() -> HelloParams {
    HelloParams {
        protocol: PROTOCOL_VERSION,
        version: "1.25.0".to_string(),
        platform: current_platform().to_string(),
        arch: current_arch().to_string(),
        home: "/home/tester".to_string(),
    }
}

#[test]
fn hello_line_is_valid_and_round_trips() {
    let hello = sample_hello();
    let line = encode_hello(&hello).expect("编码 hello");
    assert!(line.ends_with('\n'), "hello 行应以换行结尾");
    assert_eq!(line.matches('\n').count(), 1, "hello 必须是单独一行");

    let parsed = decode_hello(&line).expect("解析 hello");
    assert_eq!(parsed, hello);
    assert_eq!(parsed.protocol, 1, "protocol 必须为 1");

    // 首行形态与设计契约 §3 一致：通知 + server/hello + params。
    let value: serde_json::Value = serde_json::from_str(line.trim()).expect("hello 是 JSON");
    assert_eq!(value["jsonrpc"], "2.0");
    assert_eq!(value["method"], "server/hello");
    assert!(value.get("id").is_none(), "hello 是通知，不应有 id");
    for key in ["protocol", "version", "platform", "arch", "home"] {
        assert!(value["params"].get(key).is_some(), "hello 缺少 {key}");
    }
}

#[test]
fn hello_with_wrong_protocol_is_rejected() {
    let mut hello = sample_hello();
    hello.protocol = 2;
    let line = encode_hello(&hello).expect("编码 hello");
    let err = decode_hello(&line).expect_err("protocol=2 应被拒绝");
    let text = err.to_string();
    assert!(text.contains("协议版本不匹配"), "错误应可读：{text}");
}

#[test]
fn hello_with_wrong_method_is_rejected() {
    let note = Notification::new(METHOD_SERVER_INFO, serde_json::json!({})).expect("构造通知");
    let line = encode_line(&note).expect("编码通知");
    let err = decode_hello(&line).expect_err("首行不是 hello");
    assert!(err.to_string().contains("server/hello"), "{err}");
}

#[test]
fn request_round_trips_with_camel_case_params() {
    let params = FsWriteParams {
        path: "C:\\work\\a.md".to_string(),
        content: b64_encode("hello".as_bytes()),
        base_mtime: Some(1_700_000_000),
        base_size: Some(5),
        force: Some(true),
    };
    let request = Request::new("7", METHOD_FS_WRITE, &params).expect("构造请求");
    let line = encode_line(&request).expect("编码请求");
    assert_eq!(line.matches('\n').count(), 1);

    // 线上字段必须是 camelCase。
    let value: serde_json::Value = serde_json::from_str(line.trim()).expect("请求是 JSON");
    assert_eq!(value["method"], "fs.write");
    assert_eq!(value["id"], "7");
    assert_eq!(value["params"]["baseMtime"], 1_700_000_000u64);
    assert_eq!(value["params"]["baseSize"], 5);
    assert_eq!(value["params"]["force"], true);

    let message = decode_message(&line).expect("解析请求");
    match &message {
        Message::Request(parsed) => {
            assert_eq!(parsed.id, RequestId::Str("7".to_string()));
            assert_eq!(parsed.method, METHOD_FS_WRITE);
            assert_eq!(parsed.params_as::<FsWriteParams>().expect("参数反序列化"), params);
        }
        other => panic!("应解析为请求：{other:?}"),
    }
}

#[test]
fn response_round_trips_typed_result() {
    let result = FsWriteResult {
        conflict: false,
        mtime: 1_700_000_001,
        size: 12,
    };
    let response = Response::ok(RequestId::from(3), &result).expect("构造响应");
    let line = encode_line(&response).expect("编码响应");
    let message = decode_message(&line).expect("解析响应");
    match &message {
        Message::Response(parsed) => {
            assert_eq!(parsed.id, RequestId::Num(3));
            assert_eq!(parsed.result_as::<FsWriteResult>().expect("结果反序列化"), result);
        }
        other => panic!("应解析为响应：{other:?}"),
    }
}

#[test]
fn error_round_trips_with_kind() {
    let error = RpcError::conflict("远端文件已被修改").with_detail("/home/u/a.md");
    let response = ErrorResponse::new("9".into(), error.clone());
    let line = encode_line(&response).expect("编码错误");
    let value: serde_json::Value = serde_json::from_str(line.trim()).expect("错误是 JSON");
    assert_eq!(value["error"]["code"], -32001);
    assert_eq!(value["error"]["data"]["kind"], "conflict");
    assert_eq!(value["error"]["data"]["detail"], "/home/u/a.md");

    match decode_message(&line).expect("解析错误") {
        Message::Error(parsed) => {
            assert_eq!(parsed.id, RequestId::Str("9".to_string()));
            assert_eq!(parsed.error, error);
        }
        other => panic!("应解析为错误：{other:?}"),
    }
}

#[test]
fn notification_round_trips_base64_payload() {
    let payload = b64_encode(b"hello \x1b[0m world");
    let note = Notification::term_data("t1", &payload);
    let line = encode_line(&note).expect("编码通知");
    let value: serde_json::Value = serde_json::from_str(line.trim()).expect("通知是 JSON");
    assert_eq!(value["method"], "term/data");
    assert_eq!(value["params"]["termId"], "t1");

    match decode_message(&line).expect("解析通知") {
        Message::Notification(parsed) => {
            assert_eq!(parsed.method, NOTIFICATION_TERM_DATA);
            let params: TermDataParams = parsed.params_as().expect("通知参数");
            assert_eq!(params.term_id, "t1");
            assert_eq!(b64_decode(&params.data).expect("解码数据"), b"hello \x1b[0m world");
        }
        other => panic!("应解析为通知：{other:?}"),
    }

    let exit = Notification::term_exit("t2", 127);
    match decode_message(&encode_line(&exit).expect("编码 exit")).expect("解析 exit") {
        Message::Notification(parsed) => {
            assert_eq!(parsed.method, NOTIFICATION_TERM_EXIT);
            let params: TermExitParams = parsed.params_as().expect("exit 参数");
            assert_eq!(params.term_id, "t2");
            assert_eq!(params.code, 127);
        }
        other => panic!("应解析为通知：{other:?}"),
    }
}

#[test]
fn ndjson_stream_reads_messages_in_order() {
    let hello = encode_hello(&sample_hello()).expect("hello");
    let response = encode_line(
        &Response::ok(RequestId::from("1"), FsStatResult {
            path: "/tmp".to_string(),
            is_dir: true,
            size: 4096,
            mtime: 1_700_000_000,
        })
        .expect("响应"),
    )
    .expect("响应行");
    let notification = encode_line(&Notification::term_exit("t1", 0)).expect("通知行");

    // 混入空行，模拟网络上偶发的空行。
    let stream = format!("{hello}\n{response}{notification}");
    let mut reader = std::io::BufReader::new(Cursor::new(stream.into_bytes()));

    let first = read_message(&mut reader).expect("读 hello").expect("有 hello");
    assert!(matches!(first, Message::Notification(_)));
    assert_eq!(first.method(), Some(METHOD_SERVER_HELLO));

    let second = read_message(&mut reader).expect("读响应").expect("有响应");
    match second {
        Message::Response(response) => {
            let stat: FsStatResult = response.result_as().expect("stat 结果");
            assert_eq!(stat.path, "/tmp");
            assert!(stat.is_dir);
        }
        other => panic!("应读到响应：{other:?}"),
    }

    let third = read_message(&mut reader).expect("读通知").expect("有通知");
    assert_eq!(third.method(), Some(NOTIFICATION_TERM_EXIT));

    assert!(read_message(&mut reader).expect("EOF").is_none());
}

#[test]
fn single_line_limit_is_enforced() {
    // 用小上限验证逻辑，避免测试里真的分配 16 MiB。
    let mut reader = std::io::BufReader::new(Cursor::new(b"{\"a\":1}\n".to_vec()));
    assert_eq!(
        read_line_limited(&mut reader, 64).expect("正常行").as_deref(),
        Some("{\"a\":1}")
    );

    let long = vec![b'x'; 100];
    let mut reader = std::io::BufReader::new(Cursor::new(long));
    let err = read_line_limited(&mut reader, 16).expect_err("超限应报错");
    match err {
        CodecError::LineTooLong { limit, read } => {
            assert_eq!(limit, 16);
            assert!(read > 16, "应报告已读字节：{read}");
        }
        other => panic!("错误类型不对：{other:?}"),
    }

    assert_eq!(MAX_LINE_BYTES, 16 * 1024 * 1024);
    assert_eq!(MAX_READ_BYTES, 8 * 1024 * 1024);
    assert_eq!(MAX_WRITE_BYTES, 8 * 1024 * 1024);
    assert_eq!(MAX_EXEC_BYTES, 1024 * 1024);
}

#[test]
fn invalid_json_and_unknown_shape_are_reported() {
    let mut reader = std::io::BufReader::new(Cursor::new(b"not-json\n".to_vec()));
    let err = read_message(&mut reader).expect_err("非法 JSON");
    assert!(matches!(err, CodecError::InvalidJson(_)), "{err:?}");

    let err = decode_message(r#"{"jsonrpc":"2.0","id":1}"#).expect_err("缺 method/result");
    assert!(matches!(err, CodecError::InvalidMessage(_)), "{err:?}");
}

#[test]
fn base64_helpers_are_consistent() {
    let bytes: Vec<u8> = (0u8..=255).collect();
    let text = b64_encode(&bytes);
    assert_eq!(b64_decode(&text).expect("解码"), bytes);
    assert_eq!(b64_encode(b""), "");
    assert_eq!(b64_decode("").expect("空串解码"), Vec::<u8>::new());
    assert!(b64_decode("!!!").is_err());
}

#[test]
fn error_code_constants_match_design() {
    assert_eq!(CODE_INVALID_REQUEST, -32600);
    assert_eq!(CODE_METHOD_NOT_FOUND, -32601);
    assert_eq!(CODE_INVALID_PARAMS, -32602);
    assert_eq!(CODE_IO, -32000);
    assert_eq!(CODE_CONFLICT, -32001);
    assert_eq!(CODE_INTERNAL, -32603);
}

#[test]
fn empty_result_and_hello_defaults() {
    assert_eq!(encode(&Empty {}).expect("空结果"), "{}");
    let request = Request::new("1", METHOD_SERVER_INFO, serde_json::json!({})).expect("请求");
    let value: serde_json::Value = serde_json::to_value(&request).expect("请求转 JSON");
    assert_eq!(value["params"], serde_json::json!({}));
}
