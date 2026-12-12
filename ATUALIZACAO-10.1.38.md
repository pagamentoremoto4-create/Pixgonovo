# eSIM em quantidade e reposição — 10.1.38

- WhatsApp e Telegram: categoria → plano → DDD → quantidade (1, 2, 3 ou outra, até 100) → confirmação → saldo/pós-pago ou um único Pix. Mantém o preço próprio do cliente. Sem desconto automático.
- O Pix de eSIM no WhatsApp continua incluindo a dívida anterior; sem dívida, cobra apenas a compra. A regra do Telegram foi preservada.
- Estoque reservado por 15 minutos antes da geração do Pix, com controle separado das reservas compartilhadas. Pix confirmado depois desse prazo continua sendo atendido: se o estoque acabou, o pedido aguarda entrega sem nova cobrança.
- Plano com entrega híbrida: envia unidades disponíveis e mantém as demais em acompanhamento. Reposição prioriza os pedidos que já aguardam entrega, inclusive pedidos manuais antigos.
- Cada QR possui seu próprio pedido e vínculo com estoque. A entrega exibe o pedido do lote e “eSIM 1 de 3”, mantendo os detalhes da oferta e retirando as instruções de instalação. Instalação e troca continuam no atendimento individual.
- “Meus eSIMs” agrupa compras novas e mantém pedidos antigos. No painel: **eSIM → Compras em quantidade**, ou `/admin/esim/lotes`. Envio que ficou sem confirmação exige conferir e reenviar o mesmo QR no atendimento; não gera cobrança nem consome outro estoque.

## Avisos de reposição

No painel, **eSIM → Avisos de reposição**, ou `/admin/esim/reposicao`:

- Cinco modelos ativos, editáveis e alternados. Sem preço público; o botão “Comprar agora” abre a oferta com o preço do cliente.
- Destinos: Telegram principal, clientes ativos com Telegram cadastrado e grupo/canal de avisos configurado. Usa inicialmente o destino de anúncios de “Canais e vendas”. Não usa WhatsApp, grupo de vendas nem clientes virtuais do segundo bot.
- Um evento por inclusão confirmada; QR repetido é recusado. Novas inclusões pelo painel e pelo estoque no Telegram usam a mesma confirmação transacional. A implantação não anuncia estoque antigo.
- Pedidos em espera recebem prioridade; somente estoque ainda disponível é anunciado. A fila respeita limites do Telegram e ignora bloqueios. Envios com resposta incerta ficam para conferência em vez de serem repetidos automaticamente.
- É possível pausar os avisos no painel.

## Verificação

Testes com SQLite real: concorrência, cobrança única, estoque insuficiente, reserva, Pix atrasado, entrega parcial, prioridade de pedidos antigos, cancelamento individual, quantidade nos dois canais e fila de avisos. Smoke local: inicialização e páginas autenticadas de estoque, lotes e cinco modelos. Sem compras ou avisos reais durante os testes.

O arquivo de testes legado `tests/v12-runtime.test.js` refere funções removidas antes desta versão e não pertence à suíte ativa; sua falha preexistente foi identificada separadamente.
