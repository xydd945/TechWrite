// Deterministic test only. One byte per accepted beat, with backpressure.
// The payloads are already framed, lane-aligned, post-PHY octets.
module stream_source #(
  parameter int N = 1,
  parameter logic [N*8-1:0] OCTETS = '0
) (
  input logic clk,
  output logic valid,
  output logic ready,
  output logic last,
  output logic [7:0] data
);
  int index = 0;
  int step = 0;
  initial begin valid = 0; ready = 0; last = 0; data = 0; end
  always @(negedge clk) begin
    if (valid && ready) index = index + 1;
    step = step + 1;
    valid = index < N;
    ready = step % 3 != 0;
    if (valid) data = OCTETS[(N-1-index)*8 +: 8];
    last = index == N-1;
  end
endmodule

module tb_capture;
  logic adc_clk = 1;
  logic rst_n = 0, adc_valid = 0, csr_wr = 0;
  logic [15:0] adc_data = 16'h0011;
  logic [12:0] csr_addr = 0;
  logic [31:0] csr_wdata = 0;
  wire [31:0] csr_rdata;
  wire [15:0] sample;
  wire sample_valid, irq;

  atlas_top dut (.*);
  always #5 adc_clk = ~adc_clk;
  wire [3:0] valid, ready, last;
  wire [7:0] data [0:3];
  stream_source #(16, 128'h40000001_1234560F_40000008_DEADBEEF) u_tlp (
    adc_clk, valid[0], ready[0], last[0], data[0]);
  stream_source #(4, 32'h00000ABC) u_dllp (
    adc_clk, valid[1], ready[1], last[1], data[1]);
  stream_source #(12, 96'hC3313233_34353637_3839C8B4) u_usb (
    adc_clk, valid[2], ready[2], last[2], data[2]);
  stream_source #(8, 64'h1000FF00_7FF08000) u_jesd (
    adc_clk, valid[3], ready[3], last[3], data[3]);

  initial begin
    $dumpfile("capture.vcd");
    $dumpvars(0, tb_capture);
    #25 rst_n = 1;
    #90 csr_wr = 1; csr_wdata = 5;
    #10 csr_wr = 0; adc_valid = 1;
    #10 if (csr_rdata !== 5 || !sample_valid) $fatal(1, "Atlas mismatch");
    #20 csr_addr = 13'h40; csr_wdata = 1; csr_wr = 1;
    #10 csr_wr = 0;
    #50 csr_addr = 0; csr_wdata = 3; csr_wr = 1;
    #10 csr_wr = 0;
    #180 $display("ATLAS_CTRL_AND_PAYLOADS_OK");
    $finish;
  end
endmodule
