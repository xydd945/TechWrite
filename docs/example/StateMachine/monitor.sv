// SPDX-License-Identifier: MIT
// Deterministic two-instance status monitor used by the handbook.
module lane_monitor (
  input logic clk, rst_n, start, done, commit,
  output logic busy
);
  typedef enum logic [1:0] { IDLE = 2'd0, ACQUIRE = 2'd1, COMMIT = 2'd2 } phase_t;
  phase_t state, next_state;
  always_ff @(posedge clk)
    if (!rst_n) state <= IDLE;
    else state <= next_state;
  always_comb begin
    next_state = state;
    case (state)
      IDLE: if (start) next_state = ACQUIRE;
      ACQUIRE: begin
        if (done) next_state = COMMIT;
        else if (!start) next_state = IDLE;
      end
      COMMIT: if (commit) next_state = IDLE;
      default: next_state = IDLE;
    endcase
  end
  assign busy = state != IDLE;
endmodule

module arbiter (input logic clk,rst_n,advance,output logic ready);
  localparam logic [2:0] WAIT = 3'b001, GRANT = 3'b010, HOLD = 3'b100;
  logic [2:0] state;
  always_ff @(posedge clk)
    if (!rst_n) state <= WAIT;
    else case (state)
      WAIT:  if (advance) state <= GRANT;
      GRANT: state <= HOLD;
      HOLD:  state <= advance ? WAIT : GRANT;
      default: state <= WAIT;
    endcase
  assign ready = state == GRANT;
endmodule

module tb_monitor;
  logic clk = 1, rst_n = 0;
  logic start = 0, done = 0, commit = 0, start_b = 0;
  logic busy_a, busy_b, ready;
  always #5 clk = ~clk;
  lane_monitor u_lane_a (.clk, .rst_n, .start, .done, .commit, .busy(busy_a));
  lane_monitor u_lane_b (.clk, .rst_n, .start(start_b), .done, .commit, .busy(busy_b));
  arbiter u_arb (.clk, .rst_n, .advance(start), .ready);
  initial begin
    $dumpfile("monitor.vcd");
    $dumpvars(0,tb_monitor);
    #25 rst_n = 1;
    #90 start = 1;
    #30 start_b = 1;
    #30 start_b = 0;
    #40 done = 1;
    #20 commit = 1; start = 0;
    #30 commit = 0; done = 0;
    #35 $finish;
  end
endmodule
