// Synchronous sample path for the Atlas documentation project.
module capture_lane #(
  parameter int WIDTH = 16
) (
  input  logic             adc_clk,
  input  logic             rst_n,
  input  logic             enable,
  input  logic [1:0]       source,
  input  logic             adc_valid,
  input  logic [WIDTH-1:0] adc_data,
  output logic [WIDTH-1:0] sample,
  output logic             sample_valid,
  output logic [31:0]      count
);
  localparam logic [WIDTH-1:0] PATTERN = WIDTH'(16'h55aa);

  always_ff @(posedge adc_clk) begin
    if (!rst_n) begin
      sample       <= '0;
      sample_valid <= 1'b0;
      count        <= '0;
    end else begin
      sample_valid <= enable && adc_valid;
      if (enable && adc_valid) begin
        case (source)
          2'd0: sample <= adc_data;
          2'd1: sample <= PATTERN;
          2'd2: sample <= WIDTH'(count);
          default: sample <= '0;
        endcase
        count <= count + 32'd1;
      end
    end
  end
endmodule
