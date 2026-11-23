// ============================================================================
// SpaceFibre typed definitions (ECSS-E-ST-50-11C clause 5)
//
// Compile this package independently and before its consumers.  The legacy
// sf_defs.svh entry point forwards its original global type names here.
// Control-word values are defined only in sf_ctrl_words_defs.vh; the typed
// constants and constructors below are wrappers around those macros.
// ============================================================================
`include "sf_defs.vh"

package sf_pkg;

  // One 9-bit K/D character: {is_k, data[7:0]}.
  typedef struct packed {
    logic       is_k;
    logic [7:0] data;
  } sf_char_t;

  // One 36-bit control word: {sym3, sym2, sym1, sym0}.
  // sym0 is transmitted first and occupies the least-significant 9 bits.
  typedef struct packed {
    sf_char_t sym3;
    sf_char_t sym2;
    sf_char_t sym1;
    sf_char_t sym0;
  } sf_ctrl_word_t;

  // Layer-specific aliases share the same physical layout.
  typedef sf_ctrl_word_t sf_lane_cw_t;
  typedef sf_ctrl_word_t sf_multilane_cw_t;
  typedef sf_ctrl_word_t sf_datalink_cw_t;
  typedef sf_ctrl_word_t sf_rxerr_cw_t;

  // Standard PCS-side view.  This is not a bitwise alias of sf_ctrl_word_t:
  // use sf_cw_to_data_k and sf_data_k_to_cw for the explicit permutation.
  typedef struct packed {
    logic [31:0] data;
    logic [3:0]  k;
  } sf_data_k_t;

  // Fixed control words.
  localparam sf_ctrl_word_t SF_CW_SKIP = sf_ctrl_word_t'(`SF_CW_SKIP);
  localparam sf_ctrl_word_t SF_CW_IDLE = sf_ctrl_word_t'(`SF_CW_IDLE);
  localparam sf_ctrl_word_t SF_CW_INIT1 = sf_ctrl_word_t'(`SF_CW_INIT1);
  localparam sf_ctrl_word_t SF_CW_IINIT1 = sf_ctrl_word_t'(`SF_CW_IINIT1);
  localparam sf_ctrl_word_t SF_CW_INIT2 = sf_ctrl_word_t'(`SF_CW_INIT2);
  localparam sf_ctrl_word_t SF_CW_IINIT2 = sf_ctrl_word_t'(`SF_CW_IINIT2);
  localparam sf_ctrl_word_t SF_CW_PAD = sf_ctrl_word_t'(`SF_CW_PAD);
  localparam sf_ctrl_word_t SF_CW_RETRY = sf_ctrl_word_t'(`SF_CW_RETRY);
  localparam sf_ctrl_word_t SF_CW_RXERR = sf_ctrl_word_t'(`SF_CW_RXERR);

  // Parameterised control-word constructors.
  function automatic sf_ctrl_word_t sf_cw_init3(input logic [7:0] cap);
    return sf_ctrl_word_t'(`SF_CW_INIT3(cap));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_standby(input logic [7:0] reason);
    return sf_ctrl_word_t'(`SF_CW_STANDBY(reason));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_lost_signal(input logic [1:0] cause);
    return sf_ctrl_word_t'(`SF_CW_LOST_SIGNAL(cause));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_active(input logic [15:0] act16);
    return sf_ctrl_word_t'(`SF_CW_ACTIVE(act16));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_align(
    input logic [3:0] nlanes,
    input logic [3:0] lanenum
  );
    return sf_ctrl_word_t'(`SF_CW_ALIGN(nlanes, lanenum));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_sdf(input logic [4:0] vc);
    return sf_ctrl_word_t'(`SF_CW_SDF(vc));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_edf(
    input logic [7:0]  seq,
    input logic [15:0] crc16
  );
    return sf_ctrl_word_t'(`SF_CW_EDF(seq, crc16));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_sbf(
    input logic [7:0] ch,
    input logic [7:0] btype
  );
    return sf_ctrl_word_t'(`SF_CW_SBF(ch, btype));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_ebf(
    input logic       late,
    input logic       delayed,
    input logic [7:0] seq,
    input logic [7:0] crc8
  );
    return sf_ctrl_word_t'(`SF_CW_EBF(late, delayed, seq, crc8));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_sif(
    input logic [7:0] seq,
    input logic [7:0] crc8
  );
    return sf_ctrl_word_t'(`SF_CW_SIF(seq, crc8));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_fct(
    input logic [2:0] mult,
    input logic [4:0] vc,
    input logic [7:0] seq,
    input logic [7:0] crc8
  );
    return sf_ctrl_word_t'(`SF_CW_FCT(mult, vc, seq, crc8));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_ack(
    input logic [7:0] seq,
    input logic [7:0] crc8
  );
    return sf_ctrl_word_t'(`SF_CW_ACK(seq, crc8));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_nack(
    input logic [7:0] seq,
    input logic [7:0] crc8
  );
    return sf_ctrl_word_t'(`SF_CW_NACK(seq, crc8));
  endfunction

  function automatic sf_ctrl_word_t sf_cw_full(
    input logic [7:0] seq,
    input logic [7:0] crc8
  );
    return sf_ctrl_word_t'(`SF_CW_FULL(seq, crc8));
  endfunction

  // data[7:0] and k[0] correspond to sym0, the first character transmitted.
  function automatic sf_data_k_t sf_cw_to_data_k(input sf_ctrl_word_t cw);
    sf_data_k_t value;
    value.data = {cw.sym3.data, cw.sym2.data, cw.sym1.data, cw.sym0.data};
    value.k = {cw.sym3.is_k, cw.sym2.is_k, cw.sym1.is_k, cw.sym0.is_k};
    return value;
  endfunction

  function automatic sf_ctrl_word_t sf_data_k_to_cw(input sf_data_k_t value);
    sf_ctrl_word_t cw;
    cw.sym0.is_k = value.k[0];
    cw.sym0.data = value.data[7:0];
    cw.sym1.is_k = value.k[1];
    cw.sym1.data = value.data[15:8];
    cw.sym2.is_k = value.k[2];
    cw.sym2.data = value.data[23:16];
    cw.sym3.is_k = value.k[3];
    cw.sym3.data = value.data[31:24];
    return cw;
  endfunction

endpackage
