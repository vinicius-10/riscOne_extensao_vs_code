# Roda uma implementação do projeto num Vivado em lote, só com a GUI do Vivado fechada (FLUXO §7.1).
# Com a GUI aberta quem roda é a própria GUI, pela ponte (tcl/ponte_vivado.tcl); este script aplica as
# mesmas recusas dela, menos a da run "Running": a extensão já conferiu que nenhum processo roda a run,
# então um "Running" aqui é o fantasma de um Vivado que morreu, e o reset_run resolve.
#
# Uso: vivado -mode batch -source rodar_run.tcl -tclargs <projeto.xpr> <run> [forcar]
# Saída: a última linha é "RESULTADO ok <run_info>" ou "RESULTADO erro <codigo> [...]", com os códigos da
# ponte e mais "falhou" (a run terminou com erro). O código de saída do vivado.bat não é confiável.

proc run_info {run} {
    set r [get_runs $run]
    return "$run status {[get_property STATUS $r]} progress [get_property PROGRESS $r] needs_refresh [get_property NEEDS_REFRESH $r]"
}

proc resultado {texto} {
    puts "RESULTADO $texto"
    exit [expr {[string match ok* $texto] ? 0 : 1}]
}

lassign $argv xpr run opcao
# Nome de run só com letras, números e _: o get_runs aceita curinga.
if {![regexp {^[A-Za-z0-9_]+$} $run]} { resultado "erro run_invalido $run" }
if {[catch {open_project [file normalize $xpr]} e]} { resultado "erro tcl $e" }
set r [get_runs -quiet $run]
if {$r eq ""} { resultado "erro run_inexistente $run" }
set s [get_runs synth_1]
if {$opcao ne "forcar" && ([get_property NEEDS_REFRESH $s] || [get_property PROGRESS $s] ne "100%")} {
    resultado "erro synth_desatualizado [run_info synth_1]"
}
if {[catch {
    if {[get_property STATUS $r] ne "Not started"} { reset_run $r }
    launch_runs $r -jobs 4
    wait_on_run $r
} e]} { resultado "erro tcl $e" }
set st [get_property STATUS $r]
if {[get_property PROGRESS $r] eq "100%" && [string match {*Complete*} $st]} { resultado "ok [run_info $run]" }
resultado "erro falhou [run_info $run]"
