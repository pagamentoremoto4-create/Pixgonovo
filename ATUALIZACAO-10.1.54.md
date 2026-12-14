# Descrição da API na compra Premium — 10.1.54

Ao abrir o cartão de compra, a descrição é consultada por GET nos detalhes do produto da GGSOMA ou Renqis correspondente. Não depende mais de existir uma descrição na listagem sincronizada. Identificador divergente é rejeitado; falha do fornecedor utiliza somente a descrição salva desse mesmo produto. Descrições personalizadas permanecem prioritárias e não são sobrescritas. Consultas simultâneas ao mesmo produto compartilham a chamada de detalhes.

A tradução para português continua usando cache por texto original; mudanças na descrição original geram uma tradução própria. Remove marcação residual de HTML/tg-emoji e resolve entidades comuns, preservando domínios necessários às instruções.

A tela Telegram não corta mais o texto em 4.000 caracteres: quando necessário, entrega partes completas e mantém os controles de compra somente no final. Corrigidos também os callbacks servico_ e comprar_servico_ da GGSOMA que ainda passavam pelo cartão genérico. Isso cobre o Telegram principal e o Central Connect espelhado, além da apresentação WhatsApp do mesmo módulo. Não altera chaves, preços, estoque, carteiras, campanhas ou pedidos.

Validação: sete testes focados passaram, incluindo separação de fornecedores, descrição personalizada, tradução/cache, texto longo e roteamento Telegram principal/espelhado. Inicialização e páginas protegidas passaram em banco temporário. Sintaxe e diff verificados. Nenhuma compra ou mensagem a cliente real foi realizada.
