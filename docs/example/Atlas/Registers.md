# 采样控制与地址空间

[系统说明](Atlas.md) · [寄存器译码](rtl/atlas_csr.sv) · [联调步骤](Review.md)

32 位寄存器按字节寻址。未定义的位读回零，写入忽略。采样使能和数据来源共用一个控制字。

## 采样外设

向 CAP_CTRL 写入 0x03 可选择固定码并使能采样。IRQ_MASK 的偏移从中断指示块起算，对应绝对地址 0x40000040。

~~~regmap
{
  "id": "capture",
  "name": "CAPTURE",
  "base": "0x40000000",
  "byteLength": "0x0100",
  "width": 32,
  "description": "采样配置与结果",
  "tables": [
    {
      "id": "capture-ctrl",
      "name": "采样控制",
      "base": "0x40000000",
      "byteLength": "0x10",
      "offsetOrigin": "block",
      "registers": [
        {
          "name": "CAP_CTRL",
          "offset": "0x00",
          "width": 32,
          "access": "RW",
          "reset": "0x00000000",
          "description": "使能采样并选择信号来源",
          "fields": [
            {
              "name": "SOURCE",
              "bits": "2:1",
              "width": 2,
              "reset": "0",
              "description": "采样数据选择",
              "enums": [
                {
                  "value": "0",
                  "name": "INPUT",
                  "description": "使用 ADC_DATA"
                },
                {
                  "value": "1",
                  "name": "PATTERN",
                  "description": "固定码 0x55AA"
                },
                {
                  "value": "2",
                  "name": "COUNTER",
                  "description": "采样前计数值的低 16 位"
                },
                {
                  "value": "3",
                  "name": "ZERO",
                  "description": "写入全零样本"
                }
              ],
              "access": "RW"
            },
            {
              "name": "EN",
              "bits": "0",
              "width": 1,
              "reset": "0",
              "description": "允许接收有效输入",
              "access": "RW"
            }
          ]
        },
        {
          "name": "CAP_STATUS",
          "offset": "0x04",
          "width": 32,
          "access": "RO",
          "reset": "0x00000000",
          "description": "最近一个上升沿的采样状态",
          "fields": [
            {
              "name": "VALID",
              "bits": "0",
              "width": 1,
              "reset": "0",
              "description": "本周期样本有效",
              "access": "RO"
            }
          ]
        },
        {
          "name": "CAP_COUNT",
          "offset": "0x08",
          "width": 32,
          "access": "RO",
          "reset": "0x00000000",
          "description": "复位后接收的样本数量",
          "fields": [
            {
              "name": "COUNT",
              "bits": "31:0",
              "width": 32,
              "reset": "0",
              "description": "按 32 位无符号数回绕",
              "access": "RO"
            }
          ]
        },
        {
          "name": "CAP_LAST",
          "offset": "0x0C",
          "width": 32,
          "access": "RO",
          "reset": "0x00000000",
          "description": "最近一次采样结果",
          "fields": [
            {
              "name": "DATA",
              "bits": "15:0",
              "width": 16,
              "reset": "0",
              "description": "采样值，未接收新样本时保持",
              "access": "RO"
            }
          ]
        }
      ]
    },
    {
      "id": "capture-irq",
      "name": "中断指示",
      "base": "0x40000040",
      "byteLength": "0x08",
      "offsetOrigin": "block",
      "registers": [
        {
          "name": "IRQ_MASK",
          "offset": "0x00",
          "width": 32,
          "access": "RW",
          "reset": "0x00000000",
          "description": "控制中断引脚输出",
          "fields": [
            {
              "name": "ALLOW",
              "bits": "0",
              "width": 1,
              "reset": "0",
              "description": "1 表示允许输出",
              "access": "RW"
            }
          ]
        },
        {
          "name": "IRQ_ACTIVE",
          "offset": "0x04",
          "width": 32,
          "access": "RO",
          "reset": "0x00000000",
          "description": "读取当前 IRQ 电平",
          "fields": [
            {
              "name": "ACTIVE",
              "bits": "0",
              "width": 1,
              "reset": "0",
              "description": "样本有效且输出已使能时为 1",
              "access": "RO"
            }
          ]
        }
      ]
    }
  ]
}
~~~

## 板级身份

位宽与频率用于检查软硬件配置是否一致。

~~~regmap
{
  "id": "identity",
  "name": "IDENTITY",
  "base": "0x40001000",
  "byteLength": "0x0100",
  "width": 32,
  "description": "只读硬件标识",
  "tables": [
    {
      "id": "board-info",
      "name": "板级信息",
      "base": "0x40001000",
      "offsetOrigin": "block",
      "byteLength": "0x0C",
      "registers": [
        {
          "name": "BOARD_ID",
          "offset": "0x00",
          "width": 32,
          "access": "RO",
          "reset": "0x41544C53",
          "description": "采集板标识",
          "fields": [
            {
              "name": "ID",
              "bits": "31:0",
              "width": 32,
              "reset": "0x41544C53",
              "description": "ASCII 字符 ATLS",
              "access": "RO"
            }
          ]
        },
        {
          "name": "CAP_WIDTH",
          "offset": "0x04",
          "width": 32,
          "access": "RO",
          "reset": "0x00000010",
          "description": "每个样本的有效位数",
          "fields": [
            {
              "name": "WIDTH",
              "bits": "7:0",
              "width": 8,
              "reset": "0x10",
              "description": "位宽为 16",
              "access": "RO"
            }
          ]
        },
        {
          "name": "CLK_MHZ",
          "offset": "0x08",
          "width": 32,
          "access": "RO",
          "reset": "0x0000007D",
          "description": "设计时钟频率，单位 MHz",
          "fields": [
            {
              "name": "MHZ",
              "bits": "7:0",
              "width": 8,
              "reset": "0x7D",
              "description": "设计值，非实测频率",
              "access": "RO"
            }
          ]
        }
      ]
    }
  ]
}
~~~
