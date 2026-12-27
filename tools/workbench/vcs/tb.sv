`timescale 1ns/1ps
module tb;
  `ifdef DW_SYNTAX_TEST
  logic broken = ;
  `endif
  logic clk=0, rst_n=0, enable=0;
  logic [15:0] adc_data=0;
  wire [15:0] sample;
  wire valid;
  capture #(.WIDTH(16)) dut(.*);
  always #5 clk=~clk;
  bit expected_valid=0;
  int checks=0;
  task automatic tick(input bit r, input bit en, input logic [15:0] data);
    rst_n=r; enable=en; adc_data=data;
    @(posedge clk); #1;
    if (valid !== (r && expected_valid) || sample !== (r?data:16'h0))
      $fatal(1, "DW_MISMATCH cycle=%0d sample=%h valid=%b",checks,sample,valid);
    $display("DW_TICK %0d %04h %b",checks,sample,valid);
    expected_valid=r && en;
    checks++;
    @(negedge clk);
  endtask
  initial begin
    $dumpfile("capture.vcd");
    $dumpvars(0,tb);
    tick(0,0,16'hffff);
    tick(1,1,16'h0001);
    tick(1,1,16'h55aa);
    tick(1,0,16'ha55a);
    tick(1,0,16'h8000);
    tick(1,1,16'hdead);
    tick(0,1,16'hbeef);
    tick(1,0,16'h0000);
    tick(1,1,16'h0080);
    tick(1,1,16'h4001);
    tick(1,0,16'hffff);
    tick(1,1,16'h1234);
    if (checks!==12) $fatal(1,"DW_INCOMPLETE");
    if ($test$plusargs("NEGATIVE_TEST")) $fatal(1,"DW_INTENTIONAL_FAILURE");
    $display("DW_VCS_PASS checks=%0d", checks);
    $finish;
  end
  initial #1000 $fatal(1,"DW_TIMEOUT");
endmodule
