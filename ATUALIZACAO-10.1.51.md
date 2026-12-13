# Central Connect — anúncios por categoria (10.1.51)

A entrada de Anúncios automáticos mostra tipos de produto: eSIM, Números SMS, ConsultaVIP, Assinaturas Premium e Serviços e desbloqueios. Cada seção exibe as categorias existentes no catálogo, quando houver mais de uma, e depois seus produtos. Seções, categorias e produtos sem estoque continuam visíveis para configuração, respeitando o estado ativo do catálogo.

Categorias e produtos têm páginas de até dez opções. Consultas de estoque só ocorrem para os dez produtos visíveis. Busca dentro da seção/categoria e busca geral são separadas; voltar da campanha preserva a posição atual. Categorias usam identificadores curtos para respeitar o limite de callback do Telegram. Navegação restrita ao administrador.

A organização apenas lê o catálogo e não altera campanhas, fotos, legendas, intervalos, próximos envios, destinos, estoques, preços ou saldos. Sem migração de dados ou publicação de anúncios durante a validação.

Validação: 56 testes Python do segundo bot passaram, incluindo integração HTTP com o projeto central, navegação e preservação de campanhas. Inicialização do Node e páginas protegidas passaram com banco temporário. Compilação Python, sintaxe JavaScript e diff verificados. Ajustada a limpeza de stream em um teste de PDF para evitar atividade assíncrona após remoção do arquivo temporário.
