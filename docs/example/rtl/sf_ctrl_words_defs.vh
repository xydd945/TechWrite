// ============================================================================
// SpaceFibre control words
// Source: ECSS-E-ST-50-11C clauses 5.3.3 to 5.3.6, Tables 5-3 to 5-8
//
// Representation:
//   One character = 9 bits = {is_k, data[7:0]}, where data is the 8-bit
//   D-code or K-code value from Table 5-12 (e.g. D14.6 = 8'hCE).
//   One control word = 36 bits = {c3, c2, c1, c0}, c0 = first symbol sent.
//   These are character sequences, not fixed 10-bit symbols: the 10-bit
//   encoding of each character depends on the current running disparity.
//   Use sf_8b10b_defs.vh to encode each character before serialisation.
//   For SystemVerilog packed-struct views include sf_ctrl_words_types.svh:
//     sf_ctrl_word_t cw = `SF_CW_SKIP;  logic [35:0] bus = cw;
//
// Quick reference (symbol0 .. symbol3):
//   SKIP        K28.7  D14.6  D31.3  D31.3
//   IDLE        K28.7  D14.6  D15.6  D15.6
//   INIT1       K28.5  D14.6  D6.2   D6.2
//   iINIT1      K28.5  D17.1  D25.5  D25.5
//   INIT2       K28.5  D14.6  D6.5   D6.5
//   iINIT2      K28.5  D17.1  D25.2  D25.2
//   INIT3       K28.5  D14.6  D24.1  Capability
//   STANDBY     K28.7  D14.6  D30.3  Reason
//   LOST_SIGNAL K28.7  D14.6  D4.3   {6'b0, LOS_Cause}
//   ACTIVE      K28.7  D0.1   ACT_LS ACT_MS
//   ALIGN       K28.7  D23.3  LANES  iLANES
//   PAD         K28.7  K27.7  K27.7  K27.7
//   SDF         K28.7  D16.2  VC     D0.0
//   EDF         K28.0  SEQ    CRC_L  CRC_M
//   SBF         K28.7  D29.2  BC     B_TYPE
//   EBF         K28.2  STATUS SEQ    CRC8
//   SIF         K28.7  D4.2   SEQ    CRC8
//   FCT         K28.3  M/C    SEQ    CRC8
//   ACK         K28.7  D2.5   SEQ    CRC8
//   NACK        K28.7  D27.5  SEQ    CRC8
//   FULL        K28.7  D15.3  SEQ    CRC8
//   RETRY       K28.7  D7.4   D0.0   D0.0
//   RXERR       K0.0   D0.0   D0.0   D0.0  (never transmitted)
//
// Usage example:
//   localparam [35:0] CW_SKIP = `SF_CW_SKIP;
//   wire [35:0] cw_fct = `SF_CW_FCT(3'd2, 5'd1, 8'h10, 8'hA5);
//   wire [8:0]  sym0 = `SF_CW_CHAR(cw_fct, 0);  // 9-bit K/D character
// Encode sym0..sym3 with the 8B/10B encoder using the current RD.
// ============================================================================
`ifndef SF_CTRL_WORDS_DEFS_VH
`define SF_CTRL_WORDS_DEFS_VH

`include "sf_8b10b_defs.vh"

// Character and control word packing
`define SF_CHAR_D(v)      {1'b0, ((v) & 8'hFF)}
`define SF_CHAR_K(v)      {1'b1, ((v) & 8'hFF)}
`define SF_CW(c0,c1,c2,c3) { (c3), (c2), (c1), (c0) }
`define SF_CW_W           36
`define SF_CW_CHAR_W      9
`define SF_CW_CHAR_MASK   9'h1FF
`define SF_CW_CHAR(cw,n)  (((cw) >> (9*(n))) & 9'h1FF)
`define SF_CHAR_IS_K(c)   (((c) >> 8) & 1'b1)
`define SF_CHAR_DATA(c)   ((c) & 8'hFF)

// Symbol bit offsets inside the 36-bit control word
`define SF_CW_SYM0_OFF 0
`define SF_CW_SYM1_OFF 9
`define SF_CW_SYM2_OFF 18
`define SF_CW_SYM3_OFF 27

// Control word identifiers (second symbol of each control word)
`define SF_ID_LLCW     `SF_D14_6
`define SF_ID_ILLCW    `SF_D17_1
`define SF_ID_SKIP     `SF_D31_3
`define SF_ID_IDLE     `SF_D15_6
`define SF_ID_INIT1    `SF_D6_2
`define SF_ID_IINIT1   `SF_D25_5
`define SF_ID_INIT2    `SF_D6_5
`define SF_ID_IINIT2   `SF_D25_2
`define SF_ID_INIT3    `SF_D24_1
`define SF_ID_STANDBY  `SF_D30_3
`define SF_ID_LOS      `SF_D4_3
`define SF_ID_ACTIVE   `SF_D0_1
`define SF_ID_ALIGN    `SF_D23_3
`define SF_ID_SDF      `SF_D16_2
`define SF_ID_SBF      `SF_D29_2
`define SF_ID_SIF      `SF_D4_2
`define SF_ID_EDF      `SF_K28_0  // first symbol (K code)
`define SF_ID_EBF      `SF_K28_2  // first symbol (K code)
`define SF_ID_FCT      `SF_K28_3  // first symbol (K code)
`define SF_ID_ACK      `SF_D2_5
`define SF_ID_NACK     `SF_D27_5
`define SF_ID_FULL     `SF_D15_3
`define SF_ID_RETRY    `SF_D7_4

// Field helpers
`define SF_FCT_CH(mult,vc)        ((((mult) & 3'h7) << 5) | ((vc) & 5'h1F))
`define SF_FCT_MULT_OFF           5
`define SF_FCT_MULT_MASK          3'h7
`define SF_FCT_VC_OFF             0
`define SF_FCT_VC_MASK            5'h1F

`define SF_ALIGN_LANES(n,ln)      ((((ln) & 4'hF) << 4) | ((n) & 4'hF))
`define SF_ALIGN_ILANES(n,ln)     ((~`SF_ALIGN_LANES(n,ln)) & 8'hFF)
`define SF_ALIGN_NLANES_OFF       0
`define SF_ALIGN_NLANES_MASK      4'hF
`define SF_ALIGN_LANENUM_OFF      4
`define SF_ALIGN_LANENUM_MASK     4'hF

`define SF_EBF_STATUS(late,delayed) ((((delayed) & 1'b1) << 1) | ((late) & 1'b1))
`define SF_EBF_LATE_OFF            0
`define SF_EBF_DELAYED_OFF         1

`define SF_INIT3_CAP(lr,ls,scr,mlc,rs) (((lr)&1'b1) | (((ls)&1'b1)<<1) | (((scr)&1'b1)<<2) | (((mlc)&1'b1)<<3) | (((rs)&1'b1)<<4))
`define SF_INIT3_LINKRESET_OFF     0
`define SF_INIT3_LANESTART_OFF     1
`define SF_INIT3_SCRAMBLED_OFF     2
`define SF_INIT3_MLCAP_OFF         3
`define SF_INIT3_ROUTING_OFF       4

`define SF_STANDBY_REASON(sup,as,lsl,impl,r4) (((sup)&1'b1) | (((as)&1'b1)<<1) | (((lsl)&1'b1)<<2) | (((impl)&1'b1)<<3) | (((r4)&4'hF)<<4))
`define SF_STANDBY_SUPPORTED_OFF  0
`define SF_STANDBY_AUTOSTART_OFF  1
`define SF_STANDBY_LANESTART_OFF  2
`define SF_STANDBY_IMPL_OFF       3
`define SF_STANDBY_REASON4_OFF    4

`define SF_LOST_CAUSE(c)          ((c) & 2'h3)
`define SF_LOST_CAUSE_OFF         0
`define SF_LOST_CAUSE_MASK        2'h3

// ----------------------------------------------------------------------------
// Fixed and parameterised control words
// ----------------------------------------------------------------------------
`define SF_CW_SKIP       `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D14_6), `SF_CHAR_D(`SF_D31_3), `SF_CHAR_D(`SF_D31_3))
`define SF_CW_IDLE       `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D14_6), `SF_CHAR_D(`SF_D15_6), `SF_CHAR_D(`SF_D15_6))
`define SF_CW_INIT1      `SF_CW(`SF_CHAR_K(`SF_K28_5), `SF_CHAR_D(`SF_D14_6), `SF_CHAR_D(`SF_D6_2),  `SF_CHAR_D(`SF_D6_2))
`define SF_CW_IINIT1     `SF_CW(`SF_CHAR_K(`SF_K28_5), `SF_CHAR_D(`SF_D17_1), `SF_CHAR_D(`SF_D25_5), `SF_CHAR_D(`SF_D25_5))
`define SF_CW_INIT2      `SF_CW(`SF_CHAR_K(`SF_K28_5), `SF_CHAR_D(`SF_D14_6), `SF_CHAR_D(`SF_D6_5),  `SF_CHAR_D(`SF_D6_5))
`define SF_CW_IINIT2     `SF_CW(`SF_CHAR_K(`SF_K28_5), `SF_CHAR_D(`SF_D17_1), `SF_CHAR_D(`SF_D25_2), `SF_CHAR_D(`SF_D25_2))
`define SF_CW_INIT3(cap) `SF_CW(`SF_CHAR_K(`SF_K28_5), `SF_CHAR_D(`SF_D14_6), `SF_CHAR_D(`SF_D24_1), `SF_CHAR_D(cap))
`define SF_CW_STANDBY(reason) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D14_6), `SF_CHAR_D(`SF_D30_3), `SF_CHAR_D(reason))
`define SF_CW_LOST_SIGNAL(cause) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D14_6), `SF_CHAR_D(`SF_D4_3), `SF_CHAR_D(`SF_LOST_CAUSE(cause)))
`define SF_CW_ACTIVE(act16) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D0_1), `SF_CHAR_D((act16) & 8'hFF), `SF_CHAR_D(((act16) >> 8) & 8'hFF))
`define SF_CW_ALIGN(nlanes,lanenum) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D23_3), `SF_CHAR_D(`SF_ALIGN_LANES(nlanes,lanenum)), `SF_CHAR_D(`SF_ALIGN_ILANES(nlanes,lanenum)))
`define SF_CW_PAD        `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_K(`SF_K27_7), `SF_CHAR_K(`SF_K27_7), `SF_CHAR_K(`SF_K27_7))
`define SF_CW_SDF(vc)    `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D16_2), `SF_CHAR_D((vc) & 8'h1F), `SF_CHAR_D(`SF_D0_0))
`define SF_CW_EDF(seq,crc16) `SF_CW(`SF_CHAR_K(`SF_K28_0), `SF_CHAR_D(seq), `SF_CHAR_D((crc16) & 8'hFF), `SF_CHAR_D(((crc16) >> 8) & 8'hFF))
`define SF_CW_SBF(ch,btype) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D29_2), `SF_CHAR_D(ch), `SF_CHAR_D(btype))
`define SF_CW_EBF(late,delayed,seq,crc8) `SF_CW(`SF_CHAR_K(`SF_K28_2), `SF_CHAR_D(`SF_EBF_STATUS(late,delayed)), `SF_CHAR_D(seq), `SF_CHAR_D(crc8))
`define SF_CW_SIF(seq,crc8) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D4_2), `SF_CHAR_D(seq), `SF_CHAR_D(crc8))
`define SF_CW_FCT(mult,vc,seq,crc8) `SF_CW(`SF_CHAR_K(`SF_K28_3), `SF_CHAR_D(`SF_FCT_CH(mult,vc)), `SF_CHAR_D(seq), `SF_CHAR_D(crc8))
`define SF_CW_ACK(seq,crc8) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D2_5), `SF_CHAR_D(seq), `SF_CHAR_D(crc8))
`define SF_CW_NACK(seq,crc8) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D27_5), `SF_CHAR_D(seq), `SF_CHAR_D(crc8))
`define SF_CW_FULL(seq,crc8) `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D15_3), `SF_CHAR_D(seq), `SF_CHAR_D(crc8))
`define SF_CW_RETRY      `SF_CW(`SF_CHAR_K(`SF_K28_7), `SF_CHAR_D(`SF_D7_4), `SF_CHAR_D(`SF_D0_0), `SF_CHAR_D(`SF_D0_0))
`define SF_CW_RXERR      `SF_CW(`SF_CHAR_K(`SF_K00_0), `SF_CHAR_D(`SF_D0_0), `SF_CHAR_D(`SF_D0_0), `SF_CHAR_D(`SF_D0_0))

`endif  // SF_CTRL_WORDS_DEFS_VH
