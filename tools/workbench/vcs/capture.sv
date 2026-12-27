module capture #(parameter int WIDTH = 16) (
  input logic clk, rst_n, enable,
  input logic [WIDTH-1:0] adc_data,
  output logic [WIDTH-1:0] sample,
  output logic valid
);
  logic ready;
  capture_gate u_gate (.clk(clk), .rst_n(rst_n), .enable(enable), .ready(ready));
  always_ff @(posedge clk) begin
    if (!rst_n) begin sample <= '0; valid <= 0; end
    else begin sample <= adc_data; valid <= ready; end
  end
endmodule
