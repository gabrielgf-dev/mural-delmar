# Mural Delmar

Mural responsivo para apresentar ações do Projeto Delmar. A interface usa HTML, CSS e JavaScript. O backend usa Node.js e SQLite.

## Rodar no Windows

Com Node.js 22.13 ou superior, crie um arquivo chamado `.env` ao lado de `package.json` e defina nele a senha do painel:

```dotenv
DELMAR_ADMIN_PASSWORD="escolha-uma-senha-para-publicar"
```

Depois, abra o terminal na pasta do projeto e execute:

```powershell
npm start
```

Abra http://127.0.0.1:3000 para ver o mural. Acesse http://127.0.0.1:3000/admin e entre com a senha definida no arquivo `.env` para publicar, editar ou excluir ações. Se uma senha já estiver definida como variável do terminal, ela tem prioridade.

## Usar Supabase

Configure `SUPABASE_URL` e `SUPABASE_SECRET_KEY` no `.env` do servidor. Com essas duas variáveis, o mural usa as tabelas da migração em `supabase/migrations/` e o bucket privado `delmar-media`. O terminal mostra `(Supabase)` ao iniciar. Sem as duas variáveis, deixe ambas fora do arquivo para usar o SQLite local.

No Supabase gratuito, cada envio pode ter até 50 MB. A senha do painel continua sendo configurada em `DELMAR_ADMIN_PASSWORD`.

## Publicar no Render

Crie um **Web Service** a partir da branch `main`, com runtime **Node** e tipo de instância **Free**. Use `node --check server.js` como comando de build e `npm start` para iniciar.

Em **Environment**, configure `SUPABASE_URL`, `SUPABASE_SECRET_KEY` e uma senha para `DELMAR_ADMIN_PASSWORD`. As variáveis `RENDER` e `PORT` são fornecidas pelo serviço.

Na **Biblioteca de mídia**, selecione os arquivos e clique em **Enviar arquivos**. Depois, escolha uma foto ou vídeo ao criar ou editar uma ação. Um arquivo pode ser usado em várias ações. Os formatos aceitos são JPEG, PNG, WebP, MP4 e WebM. Para vídeos, MP4 com H.264 e áudio AAC é uma opção para reprodução no navegador.

Os arquivos ficam em `data/media/` e os registros em `data/mural.sqlite`. A aplicação grava o envio aos poucos, sem limite próprio de tamanho. O espaço disponível e os limites do sistema de arquivos determinam o tamanho que cabe. Para preservar a biblioteca e as ações, faça backup da pasta `data/` com o servidor desligado.

A versão inicial inclui um relato sobre o mutirão de outubro e dois exemplos sinalizados. As imagens de capa que acompanham o protótipo são ilustrativas. O servidor escuta apenas no computador local.

## Logo do Delmar

Salve a imagem em `public/logo-delmar.png`, `public/logo-delmar.jpg` ou `public/logo-delmar.jpeg` e atualize a página. O mural e o painel usam o mesmo cabeçalho.
