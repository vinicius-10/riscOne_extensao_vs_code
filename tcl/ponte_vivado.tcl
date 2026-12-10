# Ponte entre a GUI do Vivado e a extensão RISC-V do VS Code.
#
# Carregada na GUI (Tools > Run Tcl Script, ou pelo Vivado_init.tcl), deixa a extensão pedir à própria
# GUI que rode uma implementação do projeto aberto: um Vivado só mexe no projeto, a GUI mostra a
# execução em Design Runs e nada é sobrescrito. A conversa é por arquivos (sem rede, o antivírus não
# atrapalha) em <raiz do processador>/build/ponte_vivado/, a raiz sendo a pasta acima da do .xpr:
#   ponte-<pid>.txt     batimento da ponte (reescrito a cada segundo): pid, projeto, hora
#   pedido-<id>.txt     uma linha: ping | estado <run> | rodar <run> [forcar] [reiniciar]
#                       forcar: roda mesmo com o synth_1 desatualizado; reiniciar: reseta mesmo com a
#                       run "Running" (fantasma de um Vivado morto: a extensão confere antes que nenhum
#                       processo roda o runme.bat dela)
#   resposta-<id>.txt   resultado, escrito por inteiro (via .tmp + rename)
# Um pedido é reivindicado por rename (com duas GUIs abertas, só uma executa) e é ignorado se tiver mais
# de 30 s (a GUI estava fechada quando ele foi feito).

namespace eval ::riscv_ponte {
    variable versao 1
    variable intervalo 1000
    variable validade_ms 30000
}

# Só na GUI: o Vivado_init.tcl também roda nos Vivados em batch (as execuções, os scripts).
if {[info exists ::rdi::mode] && $::rdi::mode ne "gui"} { return }

proc ::riscv_ponte::pasta {} {
    if {[catch {current_project} p] || $p eq ""} { return "" }
    return [file join [file dirname [get_property DIRECTORY [current_project]]] build ponte_vivado]
}

# Escreve o arquivo por inteiro: quem lê nunca vê metade.
proc ::riscv_ponte::escrever {arquivo texto} {
    set tmp "$arquivo.tmp"
    set f [open $tmp w]
    puts -nonewline $f $texto
    close $f
    file rename -force $tmp $arquivo
}

proc ::riscv_ponte::run_info {run} {
    set r [get_runs $run]
    return "$run status {[get_property STATUS $r]} progress [get_property PROGRESS $r] needs_refresh [get_property NEEDS_REFRESH $r]"
}

proc ::riscv_ponte::executar {linha} {
    set args [regexp -all -inline {\S+} $linha]
    set cmd [lindex $args 0]
    # Nome de run só com letras, números e _: o get_runs aceita curinga (rodar impl_* lançaria todas).
    if {$cmd in {estado rodar} && ![regexp {^[A-Za-z0-9_]+$} [lindex $args 1]]} { return "erro run_invalido [lindex $args 1]" }
    switch -- $cmd {
        ping {
            variable versao
            return "ok ponte $versao pid [pid] projeto [get_property DIRECTORY [current_project]]/[current_project].xpr"
        }
        estado {
            set run [lindex $args 1]
            if {[get_runs -quiet $run] eq ""} { return "erro run_inexistente $run" }
            return "ok\n[run_info synth_1]\n[run_info $run]"
        }
        rodar {
            set run [lindex $args 1]
            set forcar [expr {"forcar" in [lrange $args 2 end]}]
            set reiniciar [expr {"reiniciar" in [lrange $args 2 end]}]
            set r [get_runs -quiet $run]
            if {$r eq ""} { return "erro run_inexistente $run" }
            if {!$reiniciar && ([string match {*Running*} [get_property STATUS $r]] || [string match {*Queued*} [get_property STATUS $r]])} {
                return "erro ja_rodando [run_info $run]"
            }
            set s [get_runs synth_1]
            if {!$forcar && ([get_property NEEDS_REFRESH $s] || [get_property PROGRESS $s] ne "100%")} {
                return "erro synth_desatualizado [run_info synth_1]"
            }
            if {[get_property STATUS $r] ne "Not started"} { reset_run $r }   ;# também depois de um erro (progresso 0%)
            launch_runs $r -jobs 4
            return "ok lancado [run_info $run]"
        }
        default { return "erro comando_desconhecido $cmd" }
    }
}

proc ::riscv_ponte::passo {} {
    variable validade_ms
    set pasta [pasta]
    if {$pasta eq ""} { return }
    file mkdir $pasta
    escrever [file join $pasta ponte-[pid].txt] \
        "pid [pid]\nprojeto [get_property DIRECTORY [current_project]]/[current_project].xpr\nhora [clock milliseconds]\n"
    foreach p [lsort [glob -nocomplain -directory $pasta pedido-*.txt]] {
        set meu "$p.[pid]"
        if {[catch {file rename $p $meu}]} { continue }
        set id [string range [file rootname [file tail $p]] 7 end]
        if {[clock milliseconds] - [file mtime $meu] * 1000 > $validade_ms} {
            file delete $meu
            continue
        }
        set f [open $meu r]; set linha [string trim [read $f]]; close $f
        if {[catch {executar $linha} res]} { set res "erro tcl $res" }
        escrever [file join $pasta resposta-$id.txt] "$res\n"
        file delete $meu
    }
}

proc ::riscv_ponte::tick {} {
    variable intervalo
    if {[catch ::riscv_ponte::passo erro]} { puts "RISCV_PONTE: $erro" }
    after $intervalo ::riscv_ponte::tick
}

# Carregar de novo não cria um segundo timer.
foreach a [after info] { if {[string match *riscv_ponte* [lindex [after info $a] 0]]} { after cancel $a } }
puts "RISCV_PONTE: ponte $::riscv_ponte::versao ativa (pid [pid])"
::riscv_ponte::tick
