# Estoque com DDD por imagem e avisos no grupo de compras — 10.1.40

## Cadastro

No WhatsApp do número conectado, abra “Você / Mensagem para mim”, envie **estoque**, escolha categoria e plano:

- **1 — Adicionar 1 QR Code:** mantém o DDD informado manualmente.
- **2 — Adicionar vários:** lê a anotação de DDD em cada imagem. Sem identificação segura, cadastra como DDD aleatório. Envie um QR por imagem e digite **finalizar**.

A conferência agrupa a quantidade por DDD. **1** confirma, **2** continua enviando e **3** permite corrigir o DDD de uma unidade. A leitura consulta as anotações da imagem, não identifica o DDD real pelo conteúdo do código de ativação. Confira antes de confirmar.

O Telegram mantém o cadastro individual como antes. Nos lotes, usa a identificação por imagem, mostra os DDDs e permite aplicar um DDD manual a todos antes de confirmar. Os arquivos enviados pelo administrador são processados em sequência para preservar os itens de álbuns.

No painel, uma imagem mantém o campo manual. Ao enviar várias imagens, a conferência mostra os DDDs reconhecidos. “Corrigir DDD por unidade” permite alterar a associação antes de salvar. DDD em branco é aleatório.

O mesmo lote transacional guarda cada DDD individual e gera um único evento de reposição. Não altera preços, saldos, QR Codes existentes ou a prioridade dos pedidos pagos que aguardam estoque.

## Leitura local

OCR com modelo instalado pelo npm junto da aplicação: nenhum QR é enviado a um serviço externo. Uma fila compartilha um único processo de leitura e encerra o processo após inatividade. Reconhecimento exige duas leituras concordantes, boa confiança e um dos 67 DDDs brasileiros válidos. Falta de anotação, ilegibilidade, leituras conflitantes ou falha do leitor resultam em DDD aleatório. O administrador pode corrigir a conferência.

## Grupo de reposição

Por padrão, usa o **mesmo grupo Telegram dos avisos de compra**, configurado em “Canais e vendas”. Em **eSIM → Avisos de reposição**, a opção “Usar o mesmo grupo Telegram dos avisos de compra” fica marcada por padrão; desmarque para escolher outro destino.

O painel exibe os últimos estados de envio para grupos. Uma falha de permissão no grupo não bloqueia permanentemente avisos de futuras reposições. Grupos antigos de filas pendentes não são redirecionados para o grupo novo e avisos falhos antigos não são reenviados automaticamente. Vale para as próximas inclusões confirmadas de estoque que deixem unidades disponíveis após atender os pedidos pendentes.
