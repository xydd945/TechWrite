// DigWriter · 单文件多模块例化示例
// 选中最后一个模块中的插入标记，右键“生成 RTL 例化…”。
// 先选 request_stage，再开启“多选”并选中 sample_latch。

`default_nettype none

module request_stage #(
    parameter bit ACTIVE_LEVEL = 1'b1
) (
    input  logic clk,
    input  logic rst_n,
    input  logic request,
    output logic capture
);
    always_ff @(posedge clk) begin
        if (!rst_n)
            capture <= 1'b0;
        else
            capture <= (request == ACTIVE_LEVEL);
    end
endmodule

module sample_latch #(
    parameter int WIDTH = 16
) (
    input  logic             clk,
    input  logic             rst_n,
    input  logic             capture,
    input  logic [WIDTH-1:0] data_i,
    output logic [WIDTH-1:0] data_o
);
    always_ff @(posedge clk) begin
        if (!rst_n)
            data_o <= '0;
        else if (capture)
            data_o <= data_i;
    end
endmodule

module rtl_instance_demo (
    input  logic        clk,
    input  logic        rst_n,
    input  logic        request,
    input  logic [15:0] data_i,
    output wire  [15:0] data_o
);
    wire capture;

    // INSERT_INSTANCES

endmodule

`default_nettype wire
