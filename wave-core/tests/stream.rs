use dw_wave::{
    CacheMode, Fetch, Policy, ReadKind, RequestId, SignalId, Stage, Tick, Trace, TraceSource,
};
use std::fs;
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{atomic::AtomicBool, Arc};

fn flag() -> Arc<AtomicBool> {
    Arc::new(AtomicBool::new(false))
}
fn base() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}
struct Temp(PathBuf);
impl Temp {
    fn create() -> Self {
        let seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = base().join(".tmp-workbench").join("wave-tests");
        fs::create_dir_all(&root).unwrap();
        let dir = root.join(format!("dw-wave-{}-{seed}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Temp(dir)
    }
    fn file(&self) -> PathBuf {
        self.0.join("dut.vcd")
    }
    fn disk(&self) -> Policy {
        Policy {
            directory: self.0.join("cache"),
            mode: CacheMode::Disk,
            reserve_bytes: 28u64 << 30,
            memory_bytes: 2 * 1024 * 1024,
            disk_bytes: 32 * 1024 * 1024,
        }
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn fixture(file: &Path, n: usize) {
    let mut out = std::io::BufWriter::new(fs::File::create(file).unwrap());
    write!(out,"$timescale 1ns $end\n$scope module dut $end\n$var wire 1 c clk $end\n$var wire 1 c clk_alias $end\n$var wire 12 d data [11:0] $end\n$upscope $end\n$enddefinitions $end\n").unwrap();
    for i in 0..n {
        writeln!(out, "#{i}\n{}c", i & 1).unwrap();
        if i % 11 == 0 {
            writeln!(out, "b{:012b} d", (i * 13) & 4095).unwrap();
        }
    }
    out.flush().unwrap();
}
fn scan(path: &Path, policy: Policy) -> Arc<Trace> {
    let s = Trace::open(path, policy, flag()).unwrap();
    s.scan(|_| {}).unwrap();
    s
}
fn id(s: &Trace, name: &str) -> SignalId {
    s.catalog()
        .signals
        .iter()
        .find(|x| x.name == name)
        .unwrap_or_else(|| panic!("{name} missing"))
        .id
}
fn range(s: &Trace, n: &str, a: u64, b: u64) -> Vec<(u64, String)> {
    let q = Fetch::exact(vec![id(s, n)], a, b);
    let data = s.query(&q).unwrap();
    let l = &data.signals[0];
    l.at.iter()
        .enumerate()
        .map(|(i, t)| (*t, l.value(i).unwrap().text(l.bits)))
        .collect()
}
#[test]
fn vcd_orders_delta_cycles_and_exact_u64_time() {
    let path = base().join("tools/workbench/trace-edge.vcd");
    let src = scan(&path, Policy::default());
    assert_eq!(src.progress().last, "9007199254740995");
    assert_eq!(src.catalog().signals.len(), 4);
    let changes = range(&src, "dut.clk", 3, 4);
    assert_eq!(changes, [(0, "0".into()), (4, "1".into()), (4, "0".into())]);
    assert_eq!(changes, range(&src, "dut.other_clock", 3, 4));
    let flags = range(&src, "dut.flags", 4, 9007199254740995);
    assert_eq!(flags[0].1, "xxz1");
    assert_eq!(flags[2].1, "zzzz");
    assert_eq!(flags.last().unwrap().1, "x0z1");
    assert_eq!(flags[3].0 + 1, flags[4].0);
    let q = Fetch::exact(
        vec![id(&src, "dut.clk")],
        9007199254740992,
        9007199254740993,
    );
    let data = src.query(&q).unwrap().encode(123).0;
    assert_eq!(&data[..4], b"DWV3");
    assert_eq!(
        u64::from_le_bytes(data[24..32].try_into().unwrap()),
        9007199254740993
    );
}
#[test]
fn verilator_fst_and_vcd_agree_on_inputs_and_clocks() {
    let dir = base().join("docs/example/Protocols");
    let vcd = scan(&dir.join("capture.vcd"), Policy::default());
    let fst = scan(&dir.join("capture.fst"), Policy::default());
    assert_eq!(vcd.catalog().seconds, fst.catalog().seconds);
    for s in [&vcd, &fst] {
        assert_eq!(s.progress().last, "405");
        assert_eq!(s.catalog().signals.len(), 102);
    }
    for name in [
        "tb_capture.adc_clk",
        "tb_capture.csr_wr",
        "tb_capture.csr_addr",
        "tb_capture.csr_wdata",
        "tb_capture.u_dllp.data",
        "tb_capture.u_tlp.data",
        "tb_capture.u_usb.last",
        "tb_capture.u_jesd.valid",
    ] {
        let a = range(&vcd, name, 0, 405);
        let b = range(&fst, name, 0, 405);
        assert_eq!(a, b, "{name}");
    }
    fst.purge_memory();
    let w = range(&fst, "tb_capture.csr_wdata", 120, 120);
    assert_eq!(w[0].1, "00000000000000000000000000000101");
}
#[test]
fn segment_ready_allows_early_cursor_and_cancellation() {
    let dir = Temp::create();
    fixture(&dir.file(), 80000);
    let src = Trace::open(&dir.file(), dir.disk(), flag()).unwrap();
    let mut seen = false;
    let result = src.scan(|status| {
        if status.stage == Stage::Ready {
            assert!(status.processed > 0 && status.processed < status.total);
            assert_eq!(range(&src, "dut.clk", 2, 4).last().unwrap().0, 4);
            assert!(src
                .query(&Fetch::exact(vec![SignalId(0)], 0, 79999))
                .is_err());
            src.cancel();
            seen = true;
        }
    });
    assert_eq!(result.unwrap_err(), dw_wave::CANCELLED);
    assert!(seen);
    assert_eq!(src.progress().stage, Stage::Cancelled);
    assert_eq!(dw_wave::cache_usage(&dir.disk().directory).files, 0);
}
#[test]
fn random_intervals_preceding_values_and_revision_priority() {
    let dir = Temp::create();
    fixture(&dir.file(), 250000);
    let src = scan(&dir.file(), Policy::default());
    assert!(src.progress().pages > 2);
    let mut seed = 884413u32;
    for _ in 0..160 {
        seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
        let a = u64::from(seed) % 249000;
        let b = a + u64::from(seed % 997);
        let out = range(&src, "dut.data", a, b);
        let first = if a % 11 == 0 && a >= 11 {
            a - 11
        } else {
            a - a % 11
        };
        let reference: Vec<_> = (first..=b)
            .step_by(11)
            .map(|t| (t, format!("{:012b}", (t * 13) & 4095)))
            .collect();
        assert_eq!(out, reference, "{a} to {b}");
    }
    let mut query = Fetch::exact(vec![SignalId(0)], 0, 249999);
    query.mode = ReadKind::View;
    query.pixels = 300;
    query.request = RequestId(9);
    let data = src.query(&query).unwrap();
    assert!(data.signals[0].at.len() < 2000);
    assert_eq!(data.signals[0].total, 250000);
    query.request = RequestId(8);
    assert_eq!(src.query(&query).unwrap_err(), dw_wave::STALE);
    query.mode = ReadKind::Value;
    query.from = Tick(12545);
    assert_eq!(
        src.query(&query).unwrap().signals[0]
            .value(0)
            .unwrap()
            .text(1),
        "1"
    );
}
#[test]
fn warm_reopen_corruption_disk_budget_and_raw_integrity() {
    let dir = Temp::create();
    fixture(&dir.file(), 95000);
    let path = dir.file();
    let before = fs::read(&path).unwrap();
    let policy = dir.disk();
    let disk = policy.directory.clone();
    let first = scan(&path, policy.clone());
    assert!(!first.progress().reused);
    if fs2::available_space(&dir.0).unwrap() < policy.reserve_bytes + (32 << 20) {
        return;
    }
    assert_eq!(dw_wave::cache_usage(&disk).files, 1);
    let expected = range(&first, "dut.data", 40999, 41301);
    first.purge_memory();
    assert_eq!(expected, range(&first, "dut.data", 40999, 41301));
    let cache = disk.join(format!("{}.dwidx", first.version()));
    drop(first);
    let warm = scan(&path, policy.clone());
    assert!(warm.progress().reused);
    assert_eq!(expected, range(&warm, "dut.data", 40999, 41301));
    drop(warm);
    let mut handle = fs::OpenOptions::new().write(true).open(&cache).unwrap();
    handle.seek(SeekFrom::Start(72)).unwrap();
    handle.write_all(&[0; 4]).unwrap();
    drop(handle);
    let repaired = scan(&path, policy.clone());
    assert!(!repaired.progress().reused);
    assert_eq!(expected, range(&repaired, "dut.data", 40999, 41301));
    drop(repaired);
    fs::write(disk.join("retain.txt"), "unrelated").unwrap();
    dw_wave::clear_cache(&disk).unwrap();
    assert!(disk.join("retain.txt").is_file());
    let low = scan(
        &path,
        Policy {
            reserve_bytes: u64::MAX,
            memory_bytes: 32,
            ..policy.clone()
        },
    );
    assert_eq!(low.progress().resident_bytes, 0);
    assert_eq!(expected, range(&low, "dut.data", 40999, 41301));
    assert_eq!(dw_wave::cache_usage(&disk).bytes, 0);
    assert_eq!(fs::read(&path).unwrap(), before);
    fs::OpenOptions::new()
        .write(true)
        .open(&path)
        .unwrap()
        .set_len(901)
        .unwrap();
    assert_eq!(
        low.query(&Fetch::exact(vec![SignalId(0)], 3, 4))
            .unwrap_err(),
        dw_wave::CHANGED
    );
}
#[test]
fn reject_bad_and_decreasing_events() {
    let dir = Temp::create();
    for body in [
        "#7\n1!\n#6\n0!\n",
        "b101",
        "bad VCD\n",
        "b??? !\n",
        "#18446744073709551616\n",
    ] {
        fs::write(
            dir.file(),
            format!("$var wire 4 ! x $end\n$enddefinitions $end\n{body}"),
        )
        .unwrap();
        let reader = Trace::open(&dir.file(), Policy::default(), flag()).unwrap();
        assert!(reader.scan(|_| {}).is_err(), "{body}");
    }
}

#[test]
fn edits_cover_aliases_cross_pages_and_restore_sparse_values() {
    use dw_wave::{Action, Edit};
    let dir = Temp::create();
    fixture(&dir.file(), 150000);
    let src = scan(&dir.file(), Policy::default());
    assert_eq!(src.sample_time(99999).unwrap(), Tick(99999));
    assert_eq!(src.sample_index(Tick(125001)).unwrap(), 125001);
    let signal = id(&src, "dut.data");
    let initial = src.query(&Fetch::exact(vec![signal], 20, 30)).unwrap();
    let patch = |name: &str, a, b| {
        Action::Write(Edit {
            signal: id(&src, name),
            first: a,
            last: b,
            values: vec!["x".into(), "z".into()],
        })
    };
    src.edit(0, patch("dut.data", 18, 25)).unwrap();
    assert!(src.edit(0, Action::Undo).is_err());
    let edited = src.query(&Fetch::exact(vec![signal], 20, 30)).unwrap();
    assert_eq!(
        edited.signals[0].at_time(25).unwrap().text(12),
        "z".repeat(12)
    );
    assert_eq!(
        edited.signals[0].at_time(26),
        initial.signals[0].at_time(26)
    );
    src.edit(1, Action::Undo).unwrap();
    assert_eq!(
        src.query(&Fetch::exact(vec![signal], 20, 30))
            .unwrap()
            .signals[0]
            .at,
        initial.signals[0].at
    );
    src.edit(2, Action::Redo).unwrap();
    src.edit(3, patch("dut.clk", 0, 145000)).unwrap();
    let rows = range(&src, "dut.clk_alias", 65000, 65010);
    assert_eq!(rows.last().unwrap(), &(65010, "x".into()));
    let seq = range(&src, "dut.clk_alias", 145000, 145002);
    assert_eq!(seq.last().unwrap(), &(145002, "0".into()));
}

#[test]
fn overview_equals_uncached_cells_including_delta_cycles_edits_and_boundaries() {
    let tmp = Temp::create();
    let file = tmp.file();
    let mut out = std::io::BufWriter::new(fs::File::create(&file).unwrap());
    write!(out,"$timescale 1fs $end\n$scope module ico $end\n$var wire 1 a pulse $end\n$var wire 23 d val $end\n$upscope $end\n$enddefinitions $end\n").unwrap();
    let origin = (1u64 << 53) + 5;
    for n in 0..183777u64 {
        writeln!(out, "#{}\n0a\nb{:023b} d", origin + n, n % 71).unwrap();
        if n % 701 == 0 {
            writeln!(out, "1a\nza\n0a\nxa\n0a\nbx d\nbz d\nb{:b} d", n % 71).unwrap();
        }
    }
    out.flush().unwrap();
    drop(out);
    let disk = tmp.disk();
    let slow = scan(
        &file,
        Policy {
            memory_bytes: 0,
            ..Default::default()
        },
    );
    let fast = scan(&file, disk.clone());
    assert_eq!(slow.progress().overview_bytes, 0);
    assert!(fast.progress().overview_bytes > 0);
    assert!(fast.progress().resident_bytes <= disk.memory_bytes);
    let warm = scan(&file, disk);
    assert!(warm.progress().reused);
    assert!(warm.progress().overview_bytes > 0);
    let equal = |a: &Trace, b: &Trace, f: u64, t: u64, pixels: u32, request: u32| {
        let mut q = Fetch::exact(vec![SignalId(0), SignalId(1)], origin + f, origin + t);
        q.mode = ReadKind::View;
        q.request = RequestId(request);
        q.pixels = pixels;
        let r = a.query(&q).unwrap();
        let b = b.query(&q).unwrap();
        for (x, y) in r.signals.iter().zip(b.signals.iter()) {
            assert_eq!(x.total, y.total);
            assert_eq!(x.preceding, y.preceding);
            assert_eq!(x.at, y.at, "cell t {f}:{t}");
            assert_eq!(x.packed, y.packed);
        }
    };
    for (i, (a, b, p)) in [
        (0, 183776, 1),
        (0, 183776, 12),
        (344, 172003, 4),
        (175, 183770, 5),
        (0, 183776, 1024),
        (876, 877, 4096),
        (0, 183776, 10),
    ]
    .into_iter()
    .enumerate()
    {
        equal(&slow, &fast, a, b, p, i as u32);
        equal(&slow, &warm, a, b, p, i as u32);
    }
    for t in [&fast, &warm, &slow] {
        t.edit(
            0,
            dw_wave::Action::Write(dw_wave::Edit {
                signal: SignalId(1),
                first: 6811,
                last: 66239,
                values: vec!["x".into(), "z".into(), "101".into()],
            }),
        )
        .unwrap();
    }
    equal(&slow, &fast, 0, 183776, 4, 21);
    equal(&slow, &warm, 3512, 182011, 6, 22);
    let mut full = Fetch::exact(vec![SignalId(0)], origin, origin + 183776);
    full.mode = ReadKind::View;
    full.request = RequestId(99);
    full.pixels = 1;
    let wide = fast.query(&full).unwrap();
    let col = &wide.signals[0];
    for (i, word) in ["0", "1", "z", "x"].into_iter().enumerate() {
        assert_eq!(col.at[i], origin);
        assert_eq!(col.value(i).unwrap().text(1), word);
    }
    assert_eq!(col.at.last(), Some(&(origin + 183776)));
}

#[test]
fn clocks_filter_before_sampling_and_preserve_backpressure() {
    use dw_wave::{Action, Edge, Edit, Sampling};
    for name in ["capture.vcd", "capture.fst"] {
        let t = scan(
            &base().join("docs/example/Protocols").join(name),
            Policy::default(),
        );
        let pin = |n: &str| id(&t, &format!("tb_capture.{n}"));
        let mut spec = Sampling {
            clock: Some(pin("adc_clk")),
            tests: vec![(pin("csr_wr"), true), (pin("rst_n"), true)],
            ..Default::default()
        };
        let fields = [pin("csr_addr"), pin("csr_wdata")];
        let beats = spec
            .sample(&t, Tick(0), Tick(405), &fields, &|| false)
            .unwrap();
        assert_eq!(beats.signals[1].at, [120, 160, 220]);
        let read =
            |i| u32::from_str_radix(&beats.signals[1].value(i).unwrap().text(32), 2).unwrap();
        assert_eq!([read(0), read(1), read(2)], [5, 1, 3]);
        assert_eq!(spec.count(&t, Tick(120), Tick(220), &|| false).unwrap(), 3);
        spec.exclude_start = true;
        assert_eq!(spec.count(&t, Tick(120), Tick(220), &|| false).unwrap(), 2);
        spec.exclude_start = false;
        spec.tests = vec![(pin("u_tlp.valid"), true), (pin("u_tlp.ready"), true)];
        let data = spec
            .sample(&t, Tick(0), Tick(405), &[pin("u_tlp.data")], &|| false)
            .unwrap();
        let d = &data.signals[0];
        assert_eq!(d.at.len(), 16);
        assert!(d.at.windows(2).any(|t| t[1] - t[0] == 20));
        let actual = (0..16)
            .map(|i| u8::from_str_radix(&d.value(i).unwrap().text(8), 2).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(
            actual,
            0x40000001_1234560F_40000008_DEADBEEFu128.to_be_bytes()
        );
        let tick = t.sample_index(Tick(d.at[0])).unwrap();
        t.edit(
            0,
            Action::Write(Edit {
                signal: pin("u_tlp.ready"),
                first: tick,
                last: tick,
                values: vec!["x".into()],
            }),
        )
        .unwrap();
        assert_eq!(spec.count(&t, Tick(0), Tick(405), &|| false).unwrap(), 15);
        spec.tests.clear();
        spec.edge = Edge::Falling;
        assert_eq!(spec.count(&t, Tick(5), Tick(35), &|| false).unwrap(), 4);
    }
}
#[test]
fn sampled_directory_is_stable_across_chunks_and_rejects_stale_requests() {
    use dw_wave::Sampling;
    let dir = Temp::create();
    fixture(&dir.file(), 490000);
    let t = scan(&dir.file(), Policy::default());
    let data = id(&t, "dut.data");
    let clock = Sampling {
        clock: Some(id(&t, "dut.clk")),
        ..Default::default()
    };
    let pages = clock
        .directory(&t, Tick(0), Tick(489999), &[data], &|| false, |_| {})
        .unwrap();
    assert_eq!(pages.iter().map(|p| p.count).sum::<u64>(), 245000);
    assert!(pages.windows(2).all(|p| p[0].last + 2 == p[1].first));
    for p in pages.iter().step_by(13) {
        let r = clock
            .sample(&t, Tick(p.first), Tick(p.last), &[data], &|| false)
            .unwrap();
        assert_eq!(r.signals[0].at.len() as u64, p.count);
        assert_eq!(r.signals[0].at[0], p.first);
        for (i, &at) in r.signals[0].at.iter().enumerate().step_by(47) {
            let expected = ((at - at % 11) * 13) & 4095;
            assert_eq!(
                r.signals[0].value(i).unwrap().text(12),
                format!("{expected:012b}")
            );
        }
    }
    assert!(clock.count(&t, Tick(0), Tick(400), &|| true).is_err());
    let by_time = Sampling {
        period: Some(13),
        ..Default::default()
    };
    assert_eq!(by_time.count(&t, Tick(10), Tick(36), &|| false).unwrap(), 3);
    let mut bad = clock;
    bad.clock = Some(data);
    assert!(bad.count(&t, Tick(0), Tick(1), &|| false).is_err());
}

#[test]
fn virtual_signal_uses_source_events_for_display_cursor_and_clock_sampling() {
    use dw_wave::{logic::Instruction, Action, Edit, Sampling};
    let dir = Temp::create();
    fixture(&dir.file(), 490000);
    let t = scan(&dir.file(), Policy::default());
    let data = id(&t, "dut.data");
    let pin = |id: SignalId, bits: u32| Instruction {
        pin: Some(id),
        op: "pin".into(),
        width: bits,
        ..Default::default()
    };
    let low = t
        .define(vec![
            pin(data, 12),
            Instruction {
                op: "slice".into(),
                width: 8,
                args: vec![0],
                indices: (0..8).rev().collect(),
                ..Default::default()
            },
        ])
        .unwrap();
    let inv = t
        .define(vec![
            pin(low, 8),
            Instruction {
                op: "~".into(),
                width: 8,
                args: vec![0],
                ..Default::default()
            },
        ])
        .unwrap();
    assert!(t.define(vec![pin(SignalId(999999), 1)]).is_err());
    let reference = |at: u64| format!("{:08b}", 255 - (((at - at % 11) * 13) & 255));
    let mut q = Fetch::exact(vec![inv, low], 0, 489999);
    let mut next = Some(Tick(0));
    let mut result = 0;
    while let Some(from) = next {
        q.from = from;
        let batch = t.query(&q).unwrap();
        let v = &batch.signals[0];
        result += v.total;
        for k in (0..v.at.len()).step_by(97) {
            assert_eq!(v.value(k).unwrap().text(8), reference(v.at[k]));
        }
        next = batch.more;
    }
    assert_eq!(result, (489999 / 11) + 1);
    let mut at = Fetch::exact(vec![inv], 123456, 123456);
    at.mode = ReadKind::Value;
    let exact = || t.query(&at).unwrap().signals[0].value(0).unwrap().text(8);
    assert_eq!(exact(), reference(123456));
    t.edit(
        0,
        Action::Write(Edit {
            signal: data,
            first: 123456,
            last: 123456,
            values: vec!["0101".into()],
        }),
    )
    .unwrap();
    assert_eq!(exact(), "11111010");
    t.edit(1, Action::Undo).unwrap();
    assert_eq!(exact(), reference(123456));
    let series = Sampling {
        clock: Some(id(&t, "dut.clk")),
        ..Default::default()
    };
    let out = series
        .sample(&t, Tick(8200), Tick(12900), &[inv], &|| false)
        .unwrap();
    for k in (0..out.signals[0].at.len()).step_by(51) {
        assert_eq!(
            out.signals[0].value(k).unwrap().text(8),
            reference(out.signals[0].at[k])
        );
    }
    q.mode = ReadKind::View;
    q.from = Tick(0);
    q.pixels = 1024;
    q.request = RequestId(10);
    let reduced = t.query(&q).unwrap();
    assert_eq!(reduced.signals[0].total, result);
    assert!(reduced.signals[0].at.len() < 6144);
    t.supersede(RequestId(11));
    assert_eq!(t.query(&q).unwrap_err(), dw_wave::STALE);
}

#[test]
fn memory_writes_match_with_checkpoints_disabled_or_budget_exhausted() {
    use dw_wave::{
        memory::{address, MemoryImage, WritePort},
        Sampling,
    };
    let temp = Temp::create();
    let mut file = std::io::BufWriter::new(fs::File::create(temp.file()).unwrap());
    write!(file,"$timescale 1ns $end\n$scope module ram $end\n$var wire 1 c clk $end\n$var wire 3 a addr $end\n$var wire 16 d data $end\n$var wire 2 m mask $end\n$upscope $end\n$enddefinitions $end\n").unwrap();
    for k in 0..330u64 {
        let key = if k == 300 {
            "xxx".into()
        } else {
            format!("{:03b}", k % 3)
        };
        let val = if k == 1 {
            "xzzx0000x1110011".into()
        } else {
            format!("{:016b}", k * 13)
        };
        let en = if k == 1 {
            "11"
        } else if k % 2 == 0 {
            "10"
        } else {
            "01"
        };
        writeln!(
            file,
            "#{}\n0c\nb{key} a\nb{val} d\nb{en} m\n#{}\n1c",
            2 * k,
            2 * k + 1
        )
        .unwrap();
    }
    file.flush().unwrap();
    drop(file);
    let t = scan(&temp.file(), Policy::default());
    let port = WritePort {
        sampling: Sampling {
            clock: Some(id(&t, "ram.clk")),
            ..Default::default()
        },
        address: id(&t, "ram.addr"),
        data: id(&t, "ram.data"),
        mask: Some(id(&t, "ram.mask")),
        base: "0x10000000000000000".into(),
    };
    let slots = (0..4)
        .map(|i| address(&format!("0x1000000000000000{i}")).unwrap())
        .collect::<Vec<_>>();
    let builds = [1 << 22, 1 << 12, 0]
        .map(|n| MemoryImage::build(&t, port.clone(), n, &|| false, |_| {}).unwrap());
    assert_eq!(builds[0].info.writes, 329);
    assert_eq!(builds[0].info.unknown_address, 1);
    assert_eq!(builds[0].info.replay_from.as_deref(), Some("601"));
    assert_eq!(builds[2].info.cached_bytes, 0);
    for tick in [0, 1, 3, 7, 97, 244, 278, 365, 490, 600, 601, 605, 645, 659] {
        let read = |n: usize| builds[n].read(&t, &slots, Tick(tick), &|| false).unwrap();
        let expected = read(2);
        assert_eq!(read(0), expected);
        assert_eq!(read(1), expected);
        if tick == 1 {
            assert_eq!(expected[0].value.as_deref(), Some("00000000????????"));
        }
        if tick == 3 {
            assert_eq!(expected[1].value.as_deref(), Some("xzzx0000x1110011"));
        }
        if tick == 601 {
            assert!(expected.iter().all(|cell| cell.value.is_none()));
        }
        assert_eq!(expected[3].value, None);
    }
}
#[test]
fn atlas_register_ports_rebuild_on_native_fst_and_vcd() {
    use dw_wave::{
        memory::{address, MemoryImage, WritePort},
        Action, Edit, Sampling,
    };
    for file in ["capture.fst", "capture.vcd"] {
        let t = scan(
            &base().join("docs/example/Protocols").join(file),
            Policy::default(),
        );
        let find = |n: &str| id(&t, &format!("tb_capture.dut.{n}"));
        let port = WritePort {
            sampling: Sampling {
                clock: Some(find("adc_clk")),
                tests: vec![(find("csr_wr"), true)],
                ..Default::default()
            },
            address: find("csr_addr"),
            data: find("csr_wdata"),
            mask: None,
            base: "0".into(),
        };
        let image = MemoryImage::build(&t, port, 65536, &|| false, |_| {}).unwrap();
        let keys = vec![address("0").unwrap(), address("0x40").unwrap()];
        assert_eq!(image.info.writes, 3);
        let code = format!("{:032b}", 1);
        assert_eq!(
            image
                .find(
                    &t,
                    address("0").unwrap(),
                    address("0xffffffffffffffff").unwrap(),
                    Tick(240),
                    &code,
                    &|| false
                )
                .unwrap(),
            Some(address("0x40").unwrap())
        );
        assert_eq!(
            image
                .find(
                    &t,
                    address("0").unwrap(),
                    address("0xffffffffffffffff").unwrap(),
                    Tick(120),
                    &code,
                    &|| false
                )
                .unwrap(),
            None
        );
        let first = image.read(&t, &keys, Tick(150), &|| false).unwrap();
        assert!(first[0].value.as_ref().unwrap().ends_with("0101"));
        assert!(first[1].value.is_none());
        let last = image.read(&t, &keys, Tick(260), &|| false).unwrap();
        assert_eq!(last[0].event.as_deref(), Some("220"));
        assert_eq!(last[1].event.as_deref(), Some("160"));
        t.edit(
            0,
            Action::Write(Edit {
                signal: find("csr_wdata"),
                first: 24,
                last: 24,
                values: vec!["111".into()],
            }),
        )
        .unwrap();
        assert!(image.read(&t, &keys, Tick(200), &|| false).is_err());
    }
}

#[test]
fn cached_remote_segments_obey_project_identity_version_and_sampling_rules() {
    use dw_wave::{Batch, Segments};
    let dir = Temp::create();
    fixture(&dir.file(), 48000);
    let original = scan(&dir.file(), Policy::default());
    let disk = dir.disk();
    let path = disk.directory.clone();
    let complete = Fetch::exact(vec![SignalId(0), SignalId(2)], 900, 4100);
    let raw = original.query(&complete).unwrap().encode(21).0;
    for n in [0, 1, 48, 49, 94, raw.len() - 1] {
        assert!(Batch::decode(&raw[..n]).is_err());
    }
    let mut truncated = raw.clone();
    truncated[56..60].copy_from_slice(&u32::MAX.to_le_bytes());
    assert!(Batch::decode(&truncated).is_err());
    let mut value = Fetch::exact(vec![SignalId(2)], 1055, 1055);
    value.mode = ReadKind::Value;
    value.request = RequestId(77);
    let rec = Segments::new(disk.clone(), "fixture-A", original.version());
    rec.put(raw.clone(), 0).unwrap();
    let result = Batch::decode(&rec.get(&value).unwrap()).unwrap();
    assert_eq!(
        result.signals[0].value(0),
        original.query(&value).unwrap().signals[0].at_time(1055)
    );
    assert_eq!(result.request, value.request);
    assert!(rec.get(&Fetch::exact(vec![SignalId(2)], 5, 6)).is_none());
    assert!(rec
        .get(&Fetch::exact(vec![SignalId(1)], 1200, 1201))
        .is_none());
    assert!(Segments::new(disk.clone(), "fixture-B", original.version())
        .get(&value)
        .is_none());
    assert!(Segments::new(disk.clone(), "fixture-A", "replacement")
        .get(&value)
        .is_none());
    let mut reduced = Fetch::exact(vec![SignalId(0)], 0, 47999);
    reduced.mode = ReadKind::View;
    reduced.pixels = 300;
    reduced.request = RequestId(8);
    rec.put(original.query(&reduced).unwrap().encode(0).0, 300)
        .unwrap();
    let mut cursor = Fetch::exact(vec![SignalId(0)], 17801, 17801);
    cursor.mode = ReadKind::Value;
    assert!(rec.get(&cursor).is_none());
    assert!(rec.get(&reduced).is_some());
    let mut resize = reduced.clone();
    resize.pixels = 600;
    assert!(rec.get(&resize).is_none());
    drop(rec);
    let no_disk = Segments::new(
        Policy {
            mode: CacheMode::Memory,
            ..disk.clone()
        },
        "fixture-A",
        original.version(),
    );
    assert!(no_disk.get(&value).is_none());
    no_disk.put(raw.clone(), 0).unwrap();
    assert!(no_disk.get(&value).is_some());
    if fs2::available_space(&dir.0).unwrap() < disk.reserve_bytes + (32 << 20) {
        return;
    }
    let session = Segments::new(disk.clone(), "fixture-A", original.version());
    assert_eq!(session.usage(), (2, 0));
    assert!(session.get(&value).is_some());
    assert!(session.usage().1 > 0);
    drop(session);
    let mut foreign = path.join("local.txt");
    fs::write(&foreign, "user data").unwrap();
    for file in fs::read_dir(&path).unwrap().flatten().map(|e| e.path()) {
        if !file.extension().is_some_and(|ext| ext == "dwseg") {
            continue;
        }
        let mut f = fs::OpenOptions::new().write(true).open(file).unwrap();
        f.seek(SeekFrom::End(-4)).unwrap();
        f.write_all(&[0x42; 4]).unwrap();
    }
    assert!(Segments::new(disk.clone(), "fixture-A", original.version())
        .get(&value)
        .is_none());
    foreign = path.join(format!("{}.dwseg", "0".repeat(64)));
    fs::write(&foreign, ["DWSEG001", &"1".repeat(64)].concat()).unwrap();
    dw_wave::clear_cache(&path).unwrap();
    assert!(foreign.is_file() && path.join("local.txt").is_file());
    let low = Segments::new(
        Policy {
            reserve_bytes: u64::MAX,
            memory_bytes: 16,
            ..disk.clone()
        },
        "fixture-A",
        original.version(),
    );
    low.put(raw, 0).unwrap();
    assert_eq!(low.usage().1, 0);
    assert_eq!(dw_wave::cache_usage(&path).files, 0);
}
