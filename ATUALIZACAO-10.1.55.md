# Central Connect — grade de categorias dos anúncios (10.1.55)

A entrada dos anúncios lista os tipos disponíveis antes dos produtos: Comprar eSIM, Assinaturas Premium, WhatsApp/Números SMS, ConsultaVIP e demais áreas com produtos ativos, incluindo eSIM Global, IPTV, Recargas, Compatibilidade e Serviços.

Em Assinaturas Premium, a navegação usa a mesma definição de grupos, nomes e ícones da loja, compartilhada em premium-categories.json. Categorias brutas de fornecedores (Produtos digitais / ...) são agrupadas em Gemini, ChatGPT, Design, Música etc. São exibidas em três colunas, em botões azuis, com busca e Todos os produtos da seção. Escolher a categoria abre os produtos e escolher um produto abre sua campanha, nunca uma compra. As demais áreas com subdivisões também usam grade paginada.

A alteração não grava novos valores nas campanhas, não troca fotos/legendas, não muda intervalos ou destinos e não ativa anúncios. Mantidos busca geral, volta da campanha e verificações de administrador.

Validação: 58 testes Python passaram, incluindo a entrada por tipo, grade de três colunas, agrupamento, busca, callback limitado e preservação de campanhas. Teste Node verifica que a loja usa exatamente a mesma definição compartilhada. Inicialização em banco temporário e páginas protegidas verificadas; sintaxe e diff conferidos. Sem anúncios ou mensagens reais durante os testes.
