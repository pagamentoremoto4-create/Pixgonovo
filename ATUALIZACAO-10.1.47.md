# ConsultaVIP: cartões, status Dhru, texto/PDF Yan e nova tentativa — 10.1.47

## Telegram
- Um cartão de acompanhamento por consulta, com número, nome real do serviço e dados enviados. O próprio cartão muda de estado; os avisos não recebem mais o menu principal automaticamente.
- Entrada com Cancelar/Voltar; campos opcionais permitem Pular. Os botões de entrada são removidos ao enviar ao fornecedor.
- Dhru: recebido/aguardando, em processamento, concluído ou rejeitado conforme o status confirmado pela API. Callback e verificação periódica usam a mesma normalização, incluindo respostas aninhadas e variações de `in-progress`.
- Sucesso genérico da chamada HTTP sem status do pedido não significa consulta concluída.
- Resultados mantêm todos os campos retornados; respostas como “Não” não recebem uma interpretação nova.
- Resultado em texto pode ser dividido pelo limite da plataforma; apenas a última parte tem Nova consulta/Menu principal.
- Cartão e mensagem ficam registrados em banco. Edições que falham podem ser retomadas, sem publicar avisos repetidos a cada verificação.

## Refazer consulta
- Refazer consulta é oferecido após rejeição/falha confirmada do fornecedor, usando serviço e dados originais.
- Valida assinatura ativa, comando ativo, mapeamento do serviço e produto antes de reenviar.
- Registro persistente relaciona tentativa original e nova tentativa; clique duplo não cria outro pedido.
- Pedido em processamento ou com envio incerto só verifica andamento. Um resultado já pronto é reenviado sem consultar de novo.
- O recurso é para as consultas cobertas pela assinatura ConsultaVIP. Não altera preços, saldos ou pedidos avulsos das lojas.

## Yan: WhatsApp privado e Telegram
- Retorno em texto é enviado em texto; não vira PDF.
- Retorno em link tenta o PDF pelo botão da página. Quando necessário, gera PDF da página, com todos os registros na paginação conhecida da Yan.
- Falha na geração preserva a alternativa do link temporário. Nunca faz outra consulta ao fornecedor nem outra cobrança para tentar o PDF.
- Um navegador por vez, fila limitada, limites de tempo e tamanho; arquivos temporários removidos após a entrega.
- Resultados recebidos são persistidos antes de preparar arquivos. O tempo de geração do PDF não dispara o timeout da consulta.
- Preparação interrompida pode ser retomada; envio sem confirmação fica em conferência para recuperação manual, evitando entrega duplicada automática.
- Histórico recupera o resultado existente; reenviar não repete o aviso público da consulta.
- As mudanças visuais são apenas no Telegram. Layout dos demais menus, eSIM, Hero e preços permanecem fora desta alteração.

## Operação
- Chrome é instalado no cache do projeto durante o build para estar disponível no runtime do Render. Falha de disponibilidade não derruba o bot; mantém a entrega por link.
- Diagnóstico `CV47_PDF_OPERATIONAL` gera somente um PDF sintético de verificação, sem consultas pagas nem mensagens para clientes.
- Não se reutiliza uma solicitação com envio incerto para fazer nova compra. A recuperação após reinício usa o identificador já enviado ao fornecedor ou o resultado já persistido.

## Validação
- 564 testes ativos de regressão e módulos novos passaram, incluindo navegador real, download PDF pelo botão, paginação completa, autorização de resultados e retentativas, concorrência e recuperação.
- Três testes adicionais executam os handlers reais de entrega e os locks compartilhados de entrada WhatsApp/Telegram.
- O teste legado `v12-runtime.test.js` continua excluído por referências antigas removidas em versões anteriores.
- Smoke com banco temporário sem credenciais externas e páginas protegidas. Não foram feitas consultas pagas, alterações financeiras reais nem disparos de teste para clientes.
