module capture_gate(input logic clk, rst_n, enable, output logic ready);
  always_ff @(posedge clk) ready <= rst_n && enable;
endmodule
