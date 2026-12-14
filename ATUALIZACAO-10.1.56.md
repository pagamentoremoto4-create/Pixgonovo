# Anúncios: abrir novamente o produto anunciado (10.1.56)

No segundo bot, os links /start produto_ID eram encaminhados ao núcleo como callbacks sem ID. Isso gerava a mesma chave de evento em todas as aberturas do mesmo produto por um cliente. Depois da primeira abertura, novas aberturas podiam ser ignoradas como já processadas. A chave agora usa o ID da mensagem /start; duplicatas da mesma mensagem continuam protegidas.

O comando aceita /start@NomeDoBot com espaços antes do parâmetro. Antes de resolver um produto anunciado, atualiza o catálogo se estiver desatualizado. Links inválidos, produto indisponível e falha de conexão mostram aviso; falhas não são mais escondidas com uma volta ao menu principal. O /start sem produto mantém o menu inicial.

Abrir o anúncio apenas apresenta a oferta existente: não confirma compra nem altera preços, saldo, estoque ou campanhas. Os testes usam bancos temporários e chamadas simuladas, sem pedidos ou mensagens reais.

Validação: 63 testes Python e 5 testes Node da integração passaram. Incluem reabertura do mesmo anúncio, deduplicação da mesma atualização, /start com username, catálogo desatualizado, falha de conexão, link inválido, produto ausente e /start comum. Sintaxe Python/Node e git diff --check conferidos.
