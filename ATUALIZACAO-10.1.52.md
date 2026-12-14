# Ponte de leitura do catálogo Premium — 10.1.52

Nova rota administrativa protegida por Basic Auth: GET /admin/premium/catalog-json. Aceita apenas provider RENQIS/GGSOMA, busca literal q e live 0/1. A consulta ao vivo usa somente GET de catálogo/produto com as chaves já salvas, sem sincronizar, habilitar produtos, criar pedidos ou acessar clientes e saldos. Alternativamente lê a cópia sincronizada.

A resposta inclui até dez produtos, descrição original, custo USD, estoque, duração, garantia, disponibilidade e preço padrão salvo no PixGo, explicitamente separado de uma cotação de compra ao vivo. Campos privados e respostas arbitrárias do fornecedor não são retornados. Erros são genéricos para evitar exposição de credenciais. Impede consultas simultâneas duplicadas ao mesmo fornecedor/método.

O painel de diagnóstico reutiliza a conexão PixGo cifrada e vinculada ao proprietário para oferecer consultar_catalogo_premium. Não altera menus, traduções da loja, campanhas, preços ou compras.

Validação local: 592 testes Node passaram, incluindo cinco testes novos de leitura, filtros, limites, erros e posição da autenticação. Smoke de inicialização e rota protegida com banco temporário passou. O painel de diagnóstico passou 85 testes. Sem compras ou mensagens a clientes reais.
