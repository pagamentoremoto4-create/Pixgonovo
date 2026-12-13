# ConsultaVIP 10.1.48

O resultado no Telegram atualiza o cartão original da consulta. Resultados em texto aparecem no próprio cartão; PDFs substituem o cartão por um documento, mantendo a identificação do pedido e os botões.

O botão “📋 Receber em texto” entrega o conteúdo previamente salvo, sem nova consulta, geração de PDF ou cobrança. O texto da página Yan é capturado antes da exportação e da limpeza dos arquivos. Resultados longos usam uma prévia no cartão e entrega completa pelo botão; conteúdos acima de 28 mil caracteres são enviados em TXT.

A recuperação de texto exige conversa privada e propriedade da consulta, com intervalo persistente de 15 segundos entre cliques. Reenvio manual pode reutilizar o documento armazenado no Telegram. Falhas de transporte incertas não geram uma segunda entrega automática. As ações anteriores, incluindo Refazer consulta, continuam disponíveis. O fluxo WhatsApp permanece preservado.

Validação: 581 testes existentes e novos passaram na suíte ativa (excluído o teste legado v12-runtime); os 15 testes focados passaram, incluindo a integração de captura, limpeza e reutilização do resultado. Inicialização e páginas administrativas protegidas foram verificadas com banco temporário, sem contas reais ou compras. Sintaxe e diff verificados. Nenhuma consulta paga ou mensagem a cliente real foi usada no teste.
