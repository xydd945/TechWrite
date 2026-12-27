// SPDX-License-Identifier: MIT
// A clocked, synthesizable fixture with an independently forceable internal
// net and a word array. The test host supplies all inputs and clocks.
module debug_dut (
  input logic clk, rst_n, enable, write_strobe,
  input logic [3:0] index,
  input logic [7:0] stimulus,
  output logic [7:0] data_out, readback,
  output logic [15:0] samples
);
  typedef enum logic [1:0] {IDLE, CAPTURE, FLUSH} stage_t;
  stage_t state;
  logic [7:0] held /*verilator forceable*/;
  logic [7:0] ram [0:15];
  assign held = stimulus ^ 8'h5a;
  assign data_out = held;
  assign readback = ram[index];
  always_ff @(posedge clk) begin
    if (!rst_n) begin
      samples <= 0;
      state <= IDLE;
    end else begin
      if (write_strobe) ram[index] <= held;
      if (enable) samples <= samples + 1'b1;
      case(state)
        IDLE: if (enable) state <= CAPTURE;
        CAPTURE: if (!enable) state <= FLUSH;
        FLUSH: state <= IDLE;
        default: state <= IDLE;
      endcase
    end
  end
endmodule
