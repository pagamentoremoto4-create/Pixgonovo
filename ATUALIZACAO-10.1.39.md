# Estoque de eSIM pelo WhatsApp — 10.1.39

No WhatsApp do próprio número conectado à sessão do sistema, abra **Você / Mensagem para mim** e envie **estoque**.

1. Escolha a categoria e o plano. As listas têm páginas de 10 opções; use próximo/anterior.
2. Digite o DDD (ex.: 75), ou 0 para sem DDD definido.
3. Envie os QR Codes em sequência ou como álbum, um QR por imagem. Aceita foto e documento PNG/JPG/WEBP. Até 100 arquivos por lote e 8 MB por arquivo. PDF/ZIP não são aceitos.
4. Digite **finalizar**. O bot mostra recebidos, válidos, repetidos e inválidos.
5. Digite **1** para confirmar, **2** para continuar enviando ou **0** para cancelar.

Nenhuma unidade entra no estoque antes da confirmação. O preço vem do plano; o QR não identifica operadora, pacote de internet ou DDD. Planos e DDD continuam sendo selecionados pelo administrador.

A confirmação usa o mesmo fluxo transacional do painel/Telegram: valida duplicidade novamente, registra um único evento de reposição por lote e prioriza os pedidos aguardando entrega. Os avisos continuam apenas no Telegram, conforme configuração da versão 10.1.38.

O acesso exige mensagem enviada pelo aparelho autenticado e conversa privada do número consigo mesmo. Clientes, grupos, mensagens antigas de sincronização e sockets substituídos não ativam esse fluxo. Funciona nas sessões do gerenciador e nas sessões legadas; não adiciona opção ao menu dos clientes.

O lote fica salvo por até 2 horas de inatividade. Mensagens repetidas após reconexão não são contadas de novo. QR já cadastrado ou já vinculado a entrega manual não deve voltar ao estoque. Cancelamento e expiração removem apenas arquivos temporários desse fluxo, preservando os QR confirmados. Falha de envio de uma resposta não repete a inclusão já confirmada.

Validação: testes com SQLite real, fotos/documentos, autenticação do self-chat, álbum concorrente ao finalizar, reinício, duplicidade entre canais e recuperação após confirmação interrompida. Smoke local sem credenciais reais. O teste v12-runtime legado continua fora da suíte ativa por referir funções removidas anteriormente.
