# ConsultaVIP 10.1.49

Resultados do Telegram aparecem em bloco de código dentro do próprio cartão, com o recurso nativo de cópia do aplicativo. Resultados de até 256 caracteres têm também o botão “Copiar texto” com cópia direta. Conteúdos maiores mantêm acesso ao texto completo salvo.

O PDF Yan continua substituindo o cartão original, agora com uma prévia do resultado na legenda e “Copiar texto inteiro”. O download utiliza o controle nativo do documento no Telegram. O botão copia diretamente quando o conteúdo cabe no limite de 256 caracteres; acima disso, entrega o texto salvo em blocos de código. Acima de 28 mil caracteres, utiliza TXT para evitar excesso de mensagens. Nenhuma nova consulta ou cobrança é feita para recuperar o texto.

Entidades Telegram pre usam offsets UTF-16, preservando caracteres especiais e emojis sem interpretar HTML. Prévias respeitam os limites de mensagem/legenda e não substituem o conteúdo completo salvo. Reenvio e atualização de status preservam a prévia do PDF. Mantidos os controles de propriedade, intervalo entre cliques e prevenção de entrega duplicada. WhatsApp preservado.

Validação: 19 testes focados passaram, incluindo limites, cópia direta, preservação integral do texto e atualização de PDF; smoke de inicialização e páginas administrativas passou com dados temporários. Nenhuma compra, consulta paga ou mensagem a cliente real foi realizada.
