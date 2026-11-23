// ============================================================================
// Legacy SpaceFibre type names (SystemVerilog compatibility header)
//
// Compile sf_pkg.sv independently and once before including this header.
// The canonical packed types live in sf_pkg; these aliases preserve the old
// global names without defining a second, potentially divergent type layout.
// ============================================================================
`ifndef SF_CTRL_WORDS_TYPES_SVH
`define SF_CTRL_WORDS_TYPES_SVH

typedef sf_pkg::sf_char_t       sf_char_t;
typedef sf_pkg::sf_ctrl_word_t  sf_ctrl_word_t;
typedef sf_pkg::sf_lane_cw_t    sf_lane_cw_t;
typedef sf_pkg::sf_multilane_cw_t sf_multilane_cw_t;
typedef sf_pkg::sf_datalink_cw_t sf_datalink_cw_t;
typedef sf_pkg::sf_rxerr_cw_t   sf_rxerr_cw_t;

`endif  // SF_CTRL_WORDS_TYPES_SVH
