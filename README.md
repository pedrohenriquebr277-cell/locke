# Locke

Bloqueador de sites e aplicativos para Windows 10/11. Você escolhe o que proteger e por quanto tempo; depois de iniciar, **não dá para cancelar antes do fim do timer**. Feito para ajudar a manter o foco.

## Como funciona

```
┌────────────┐   TCP 127.0.0.1:47653   ┌──────────────────────────────┐
│ Locke.exe  │ ──────────────────────► │ LockeService (serviço SYSTEM)│
│ (interface)│   JSON por linha        │  • guarda o estado           │
└────────────┘                         │  • edita o arquivo hosts     │
                                       │  • encerra os apps da lista  │
                                       └──────────────────────────────┘
```

- **Interface** (`main.py`, `web/`): janela sem moldura feita com [pywebview](https://pywebview.flowrl.com/), HTML/CSS/JS puro, sem build step. Nunca calcula o fim do bloqueio: lê `ends_at` do serviço e mostra o tempo restante.
- **Serviço** (`locke_service.py`, `locke_core/`): roda em segundo plano, inicia com o Windows e mantém o bloqueio mesmo com o app fechado. Reaplica o bloco do `hosts` a cada segundo, encerra os processos da lista e, durante a sessão, trava a própria parada pelo gerenciador de serviços.
- **Contrato** (`backend_client.py`): a interface só conhece essa camada. `get_backend()` escolhe o serviço real (`backend_real.py`) ou o mock (`backend_mock.py`).

## Áreas do app

- **Início:** o dia num lugar só. Mostra o próximo bloqueio, as tarefas (com as prioridades no topo), os horários de hoje e o foco da semana. Dá para concluir e adicionar tarefas, definir urgência e prazo e criar horários ali mesmo. Durante uma sessão, vira a tela dela.
- **Nova sessão** (botão no Início): escolha um perfil de bloqueio e a duração, e comece agora ou marque um horário. A checklist fica ao lado. Durante a sessão, você marca os itens e pode adicionar novos.
- **Checklist:** editor da lista pelo teclado, com categorias. Marcar um item o conclui, com opção de desfazer. Urgência e prazo são opcionais.
- **Hábitos:** grade do mês para marcar cada dia, com meta, feitos, faltam e %. Cada hábito vale nos dias da semana escolhidos; mudar os dias ou apagar só afeta de hoje em diante. Os de hoje também aparecem no Início.
- **Progresso:** tempo focado por semana (com meta), sequência de dias, horas por dia, top 5 hábitos dos últimos 30 dias, sessões e tarefas concluídas por categoria.
- **Agenda:** grade semanal por hora. Clique num espaço vazio para criar ou num horário para editar:
  - **Sessão marcada:** acontece uma vez, numa data específica.
  - **Rotina:** repete toda semana nos dias escolhidos. Rotinas e sessões marcadas bloqueiam e têm até 8 h.
  - **Compromisso** e **Dormir:** só ocupam a Agenda, uma vez ou toda semana. Não bloqueiam nem avisam, e podem coincidir com qualquer horário.
- **Bloqueios:** perfis de bloqueio (ex.: Estudo, Sem jogos), com sites, apps e a regra de cada app:
  - **Encerrar na hora:** fecha o app quando a sessão começa.
  - **Esperar fechar:** deixa o app aberto até você fechá-lo e só então passa a bloqueá-lo. Os executáveis da Riot vêm assim por padrão, para não interromper uma partida. A regra vale para o grupo: o bloqueio desses apps começa quando nenhum deles estiver aberto.
- **Ajustes:** Aviso prévio (5, 10 ou 15 min), abrir com o Windows, começar minimizado, fechar para a bandeja e meta semanal.

**Aviso prévio:** antes de uma rotina ou sessão marcada, chega uma notificação do Windows e o Início mostra a contagem. O bloqueio começa no horário marcado. O aviso sai do ícone da bandeja, então só chega com o Locke aberto (por isso ele abre com o Windows).

**Checklist na sessão:** a lista principal só muda quando a sessão acaba. Os itens marcados saem da lista e vão para o Progresso, e os itens novos da sessão ficam para a próxima.

**Regras dos bloqueios agendados:** um agendamento criado já em andamento só vale da próxima vez, e é preciso haver ao menos 15 minutos livres entre eles. Se o PC ligar no meio de um horário, o bloqueio vale pelo tempo restante.

## Instalação (usuário)

1. Gere o instalador (veja [Build](#build)) ou baixe o `LockeSetup.exe`.
2. Dê dois cliques no `LockeSetup.exe` e siga o assistente. Ele pede permissão de administrador, instala o Locke e o serviço (início automático, reinício em caso de falha) cria o atalho no menu Iniciar e, se a opção ficar marcada, abre o Locke junto com o Windows.
3. Abra o Locke pelo menu Iniciar.

Para remover: Configurações → Aplicativos → Locke → Desinstalar. Não funciona durante uma sessão ativa.

Sem o instalador, também dá para usar `scripts\instalar_servico.ps1` / `scripts\desinstalar_servico.ps1` (PowerShell como administrador, com os `.exe` na mesma pasta).

Para atualizar, rode o `LockeSetup.exe` novo por cima (fora de uma sessão). Seus perfis, agenda, checklist e histórico continuam.

O parâmetro `--teste` abre o app com a duração de 1 minuto, para validar. `--bandeja` é usado pelo Windows ao iniciar: abre só o ícone da bandeja se o ajuste **Começar minimizado** estiver ligado.

## Desenvolvimento

```powershell
pip install -r requirements-dev.txt

# Interface com o backend de mentira (não bloqueia nada de verdade)
$env:LOCKE_BACKEND = "mock"
python main.py --teste

# Simular erros na interface
$env:LOCKE_MOCK_ERROR = "service"   # ou "admin"
```

Para testar o serviço real sem instalá-lo (como administrador): `python locke_service.py console`.

### Testes

```powershell
python -m unittest discover -s tests -p "test_*.py"
node tests/test_validate.js
```

Os testes usam arquivos e processos falsos; nenhum toca no seu `hosts`.

## Build

```powershell
.\scripts\build.ps1
```

Gera `dist\Locke.exe` e `dist\LockeService.exe` com PyInstaller e o instalador `dist\LockeSetup.exe` com [Inno Setup](https://jrsoftware.org/isinfo.php) (`winget install JRSoftware.InnoSetup`). Feche o Locke antes, e pare o serviço se for substituir o `LockeService.exe`.

## Estrutura

```
main.py, api.py         interface (pywebview) e ponte JS → backend
desktop.py              bandeja, notificações, ajustes e início com o Windows
backend_client.py       contrato + get_backend() (único ponto de troca)
backend_real.py         cliente do serviço
backend_mock.py         backend de mentira, só para desenvolver
locke_service.py        serviço do Windows
locke_core/             estado, regras, hosts, processos, servidor
web/                    HTML, CSS, JS, fontes e mascote
scripts/                build e instalação
tests/                  testes
```

## Limitações conhecidas

- **DNS seguro dos navegadores** (Chrome, Edge, Firefox) pode ignorar o `hosts`. Desative-o para sites bloqueados valerem.
- **Antivírus** pode proteger o `hosts` e barrar a escrita.
- **Administradores** conseguem encerrar o processo do serviço pelo Gerenciador de Tarefas (ele reinicia em 1 s). Para o uso diário, prefira uma conta de usuário comum.
- Mudar o **relógio do Windows** pode encerrar o bloqueio antes do fim.

## Créditos

- Fontes [Inter](https://rsms.me/inter/) e [Source Serif 4](https://github.com/adobe-fonts/source-serif), licença OFL.
- Mascote inspirado no personagem do Claude Code, da Anthropic.
