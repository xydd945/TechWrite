// Atlas / sampler with a synchronous local register interface.
// CSR_ADDR is the byte offset from 0x4000_0000. All inputs use ADC_CLK.
module atlas_top (
  input  logic        adc_clk,
  input  logic        rst_n,
  input  logic        adc_valid,
  input  logic [15:0] adc_data,
  input  logic        csr_wr,
  input  logic [12:0] csr_addr,
  input  logic [31:0] csr_wdata,
  output logic [31:0] csr_rdata,
  output logic [15:0] sample,
  output logic        sample_valid,
  output logic        irq
);
  localparam int SAMPLE_BITS = 16;
  logic [31:0] count;
  logic [1:0] source;
  logic enable;

  capture_lane #(.WIDTH(SAMPLE_BITS)) u_lane (
    .adc_clk(adc_clk), .rst_n(rst_n),
    .enable(enable), .source(source),
    .adc_valid(adc_valid), .adc_data(adc_data),
    .sample(sample), .sample_valid(sample_valid), .count(count)
  );

  atlas_csr u_csr (
    .adc_clk(adc_clk), .rst_n(rst_n),
    .csr_wr(csr_wr), .csr_addr(csr_addr),
    .csr_wdata(csr_wdata), .csr_rdata(csr_rdata),
    .sample(sample), .sample_valid(sample_valid), .count(count),
    .enable(enable), .source(source), .irq(irq)
  );
endmodule
