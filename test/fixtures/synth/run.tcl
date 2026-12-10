set_param general.maxThreads 8
read_verilog -sv {D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/opcode_pkg.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/func3_pkg.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/func7_pkg.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/alu_pkg.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/branch_pkg.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/mem_pkg.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/alu.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/control_unit.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/imm_gen.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/register_file.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/decoder.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/execution.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/instruction_memory.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/search.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/data_memory.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/write_back.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/core.sv D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/sources_1/new/top_core.sv}
read_xdc {D:/valuc/tcc/processador_riscV/vivado/processador_riscV.srcs/constrs_1/imports/constraints/Nexys-A7-100T-Master.xdc}
synth_design -top top_core -part xc7a100tcsg324-1
opt_design
place_design

route_design

write_checkpoint -force top_core_routed.dcp
report_timing_summary -max_paths 10 -file timing.rpt
report_timing -max_paths 20 -nworst 1 -path_type summary -file paths.rpt
report_utilization -file util.rpt
report_utilization -hierarchical -hierarchical_depth 4 -file util_hier.rpt
report_methodology -file methodology.rpt
report_power -file power.rpt
source {D:/valuc/tcc/processador_riscV/scripts/familias.tcl}
