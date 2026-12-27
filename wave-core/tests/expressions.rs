use dw_wave::{
    logic::{Instruction, Program},
    SignalId, Word,
};
use serde::Deserialize;
#[derive(Deserialize)]
struct Case {
    expression: String,
    plan: Vec<Instruction>,
    input: Vec<(SignalId, String)>,
    want: String,
}
#[test]
fn known_expression_results_match_both_frontends() {
    let cases: Vec<Case> = serde_json::from_str(include_str!("logic-vectors.json")).unwrap();
    assert!(cases.len() >= 47);
    for c in cases {
        let find = |id: SignalId| c.input.iter().find(|(k, _)| *k == id).unwrap().1.as_str();
        let plan = Program::compile(c.plan, |id| Ok(find(id).len() as u32))
            .unwrap_or_else(|e| panic!("{}: {e}", c.expression));
        let words = plan
            .inputs
            .iter()
            .map(|id| {
                let s = find(*id);
                Word::parse(s.as_bytes(), s.len() as u32).unwrap()
            })
            .collect::<Vec<_>>();
        let cols = words.iter().map(|w| w.0.as_slice()).collect::<Vec<_>>();
        let result = plan.evaluate(&cols).unwrap();
        assert_eq!(result.text(plan.width()), c.want, "{}", c.expression);
    }
}
#[test]
fn bad_references_are_rejected() {
    let invalid = |data: &str| {
        let steps: Vec<Instruction> = serde_json::from_str(data).unwrap();
        assert!(Program::compile(steps, |_| Ok(8)).is_err());
    };
    invalid(
        r#"[{"op":"pin","width":8,"pin":0},{"op":"slice","args":[0],"indices":[8],"width":1}]"#,
    );
    invalid(r#"[{"op":"cast","width":1,"args":[0]}]"#);
    invalid(r#"[{"op":"pin","width":7,"pin":0}]"#);
    invalid(r#"[{"op":"constant","width":1}]"#);
    invalid(r#"[{"op":"const","width":1,"literal":"2"}]"#);
}
