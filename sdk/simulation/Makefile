# Launch only for trusted sources. Keep the ordinary project flow unchanged.
# make TOP=my_top SOURCES="src/design.sv src/pkg.sv" dw-model
DW_HARNESS ?= $(dir $(lastword $(MAKEFILE_LIST)))model.cpp
TOP ?= debug_dut
SOURCES ?= debug_dut.sv
DW_OBJ ?= obj_dw
VERILATOR ?= verilator
JOBS ?= 2
DW_FLAGS ?= --public-flat-rw
ifneq (,$(findstring MINGW,$(shell uname -s))$(findstring UCRT,$(shell uname -s)))
# The MinGW linker parses the Unix -export_dynamic flag as a custom
# executable entry point. The control model links VPI statically.
DW_PLATFORM_MAKE = CFG_LDFLAGS_DYNAMIC=
DW_LINK ?= -LDFLAGS "-static -static-libgcc -static-libstdc++"
endif

.PHONY: dw-model
dw-model:
	$(VERILATOR) --cc --exe --timing --vpi $(DW_FLAGS) --timescale 1ns/1ns \
	  --prefix Vdw -CFLAGS "-DPLI_DLLISPEC= -DVL_TIME_CONTEXT" --top-module $(TOP) -j $(JOBS) --Mdir "$(DW_OBJ)" $(DW_LINK) \
	  $(SOURCES) "$(DW_HARNESS)"
	$(MAKE) -C "$(DW_OBJ)" -f Vdw.mk -j $(JOBS) $(DW_PLATFORM_MAKE)
