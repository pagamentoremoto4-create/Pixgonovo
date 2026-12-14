# Leitura de detalhes e descrição Premium — 10.1.53

A ponte Premium mantém a listagem e o estoque ao vivo quando a consulta complementar de detalhes falha. Uma descrição indisponível não pode transformar a consulta do catálogo inteiro em erro 502 nem ser substituída pela descrição de outro fornecedor.

Detalhes GGSOMA são normalizados nos envelopes data, data.product ou product, preservando o slug solicitado quando omitido e rejeitando identificador divergente. A descrição é lida de campos descritivos do próprio produto e de contêineres limitados; não percorre listas de outros produtos ou perfis dos fornecedores. A loja e a ponte passam a usar a mesma extração. Descrições personalizadas existentes continuam prioritárias e preservadas.

O catálogo retorna estado seguro da consulta complementar e indica quando não existe descrição disponível. Erros arbitrários e credenciais do fornecedor não são expostos. Preços e estoque salvos, campanhas, carteira e pedidos não são alterados por esta correção.

Validação: oito testes focados da ponte passaram. Smoke de inicialização e rota protegida passou com banco temporário; sintaxe e diff verificados. Sem compras ou mensagens a clientes.

Validação ao vivo: estoque GGSOMA retornou 44 unidades de Gemini Plus 12m Links. Como a descrição na listagem veio resumida, a ponte passa a buscar os detalhes mesmo quando existe prévia e prioriza os campos de descrição completa.
