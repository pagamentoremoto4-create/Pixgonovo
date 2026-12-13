# eSIM: acesso ao histórico e ajuda após a entrega — 10.1.43

- WhatsApp: a tela existente de categorias de Comprar eSIM passa a ter opção fixa **9 — Meus eSIMs**, inclusive sem estoque. Mantém 0 para menu principal e não cria uma tela intermediária. Mais de oito categorias usam próximo/anterior; 9 não é usado por uma categoria.
- Entrega de uma unidade volta a incluir Como instalar, Solicitar ajuda ou troca, Comprar outro eSIM e Meus eSIMs, inclusive quando comprada pelo fluxo de quantidade com quantidade 1.
- Em lotes, os QR Codes continuam compactos. Um menu único aparece depois que todas as unidades foram entregues ou as restantes canceladas. Solicitar ajuda ou troca abre a escolha da unidade e o fluxo existente de análise, sujeito à aprovação administrativa.
- Lotes com entrega posterior também recebem o menu ao terminar. A fila é persistente e exclusiva para novas compras WhatsApp com várias unidades. Não reenvia menus de compras antigas nem repete um envio interrompido/incerto.
- Não altera valores, débito, estorno, seleção de estoque ou aprovação de trocas. O Telegram conserva os botões por unidade que já possuía.
- Testes: 494 testes Node ativos passaram (o teste legado v12-runtime continua excluído), incluindo seleção da unidade, autorização, duplicidade, entrega posterior, menu de uma unidade e paginação. Inicialização local e páginas protegidas passaram sem contas externas.
- Revisões solicitadas de botão Pix universal e consultas Dhru no bot ConsultaVIP são apenas diagnósticos nesta versão; não foram implementadas.
