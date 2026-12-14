# ConsultaVIP — acesso à campanha no painel web (10.1.58)

A configuração com cinco fotos, textos e destinos foi publicada anteriormente nos menus Telegram. No navegador, faltava uma tela dedicada; o usuário só encontrava o editor genérico de campanhas.

Anúncios automáticos agora destaca ConsultaVIP • 5 fotos, textos e destinos no topo e no cartão da campanha. Ambos abrem /admin/consultavip/anuncios. A galeria mostra as cinco artes e os textos com o link do bot. A mesma tela permite marcar Status, clientes Telegram, central de avisos e grupos individuais da sessão WhatsApp, salvar intervalos, ativar e pausar. Uma rodada pausada pode ser retomada preservando seu cursor.

O painel web usa os mesmos destinos e a mesma campanha dos controles Telegram. O formulário exige autenticação do painel e token CSRF; grupos fora da sessão são recusados. Sem ativação implícita, sem seleção automática de todos os grupos, sem alteração de preços/estoque/saldo. O cartão genérico da campanha passa a apontar para a configuração própria para evitar editar campos que não representam todos os destinos do ConsultaVIP.

As telas Telegram e web mostram a próxima execução em UTC e explicam que a ativação agenda a rodada para um minuto depois, com início na próxima verificação do agendador. Nenhuma rodada existente é antecipada pela publicação. A confirmação do usuário de que as mensagens começaram a chegar foi mantida como observação operacional; não houve teste de disparo real nem reenvio manual.

Validação: 52 testes Node focados passaram (16 de anúncios, incluindo quatro HTTP novos); inicialização e navegação real do painel autenticado em banco temporário passaram, com link no índice, cinco imagens e proteção de acesso. Sintaxe Node e git diff --check passaram. Nenhum arquivo Python mudou.
