# ConsultaVIP — cinco artes, textos e destinos no Telegram (10.1.57)

A campanha ConsultaVIP tem cinco novas artes embarcadas, cinco textos de venda e botão com o endereço autorizado https://t.me/co1nsulta_bot. Os arquivos são materializados no disco persistente do aplicativo na inicialização, sem depender de anexos do chat. Fotos e textos alternam por rodada completa.

Administração → Anúncios automáticos → ConsultaVIP • Fotos e destinos está disponível no bot principal e no Central Connect. No bot ConsultaVIP, Administração → Divulgação abre o mesmo controle. Permite selecionar Status WhatsApp, clientes dos bots Telegram 1 e 2, central de avisos de compras e grupos específicos da sessão WhatsApp de anúncios. Há prévia dos cinco modelos, intervalos de 1/4/12/24h, pausar e ativar.

A ordem é Status → clientes Telegram → central de avisos → grupos selecionados. O cadastro de clientes reúne a loja principal e a loja integrada; um ID Telegram recebe uma vez por rodada, preferindo o bot principal quando presente nos dois. A central usa o destino tg_sales já configurado e o canal_vendas_id do segundo bot, deduplicados por ID real do grupo/canal. O bot Telegram só pode entregar a usuários que já tenham iniciado contato e não o tenham bloqueado.

O envio mantém o cursor e o intervalo entre grupos do agendador existente. Nenhum grupo é selecionado implicitamente. Um registro persistente por rodada/destino impede repetição das mensagens privadas e centrais após retomadas; erro ou confirmação incerta fica registrado e não é repetido automaticamente na mesma rodada. Falhas de um destino não impedem os próximos. Os totais ficam no histórico da campanha.

Na primeira instalação, apenas a campanha ConsultaVIP é pausada e preparada com as cinco novas artes, sem destinos marcados. O administrador escolhe os destinos e ativa; a primeira rodada é agendada para um minuto depois. As demais campanhas não são alteradas. Não houve disparo real de teste.

Validação: 616 testes Node atuais e 63 testes Python passaram. Os 12 novos testes incluem ordem em envio manual e no agendador real, retomada entre grupos, falhas, deduplicação, fotos/textos, grupos explícitos e autorização de administrador. Inicialização com banco temporário, migrações e páginas protegidas passaram. Sintaxe e diff conferidos. A suíte histórica v12-runtime tem 31 falhas também no código anterior, pois procura funções antigas já removidas; foi confirmada separadamente e não alterada nesta entrega.
