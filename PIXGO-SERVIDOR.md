# Pixgonovo 10.1.58 · Gerenciamento do servidor

O pacote contém apenas os arquivos alterados ou novos. Aplique na raiz da versão 10.1.58 revisada, preservando os outros arquivos. Se a main tiver mudado, mescle as duas alterações do index.js. Teste com node --test tests/pixgo-server.test.js.

Em Environment do Pixgonovo no Render, defina PIXGO_VAULT_KEY uma vez com um valor aleatório exclusivo de pelo menos 32 caracteres gerado por um gerenciador de senhas. Guarde uma cópia protegida. Não altere essa variável sem planejar o recadastro das chaves. Salvar o ambiente pode reiniciar o serviço. Mantenha o disco persistente em /data.

Acesse o painel por HTTPS em Configurações → Gerenciamento do servidor. Cadastre a chave do Render e, opcionalmente, um token GitHub restrito à leitura do conteúdo de pagamentoremoto4-create/Pixgonovo. O GitHub serve para consultar main. O Render precisa permitir consultar e reiniciar o serviço. As permissões reais dependem da chave. O teste de leitura não comprova permissão de reinício. Para substituir uma chave, salve outra. Para revogá-la, use o provedor.

Como alternativa, defina PIXGO_RENDER_API_KEY e PIXGO_GITHUB_TOKEN no ambiente do Render. Cada variável tem prioridade sobre o arquivo criptografado correspondente e desativa sua edição pelo painel. Remover a variável reativa qualquer chave anterior salva no disco.

O botão exige digitar REINICIAR. A solicitação pode interromper o atendimento. Confira Events no Render e /health depois. O bloqueio de dois minutos vale somente no processo atual. O acesso é o mesmo do administrador do painel. Não há publicação no GitHub por esse formulário nem conexão automática ao Codex.
