# Mural Delmar

Mural responsivo que reúne ações do Projeto Delmar, com um painel para gerenciar publicações, mídia e capa.

## Demonstração e status

[Mural Saí Para Ver Delmar](https://mural-delmar-beta.vercel.app/) publicado na Vercel com Supabase.

## Funcionalidades

- Listagem pública de ações por categoria.
- Painel protegido para cadastrar, editar e excluir ações.
- Biblioteca de mídia para reutilizar imagens e vídeos nas publicações.
- Capa personalizada com imagem ou vídeo.

## Tecnologias

HTML, CSS, JavaScript e Node.js. Os dados podem ficar no SQLite local ou no PostgreSQL do Supabase, com mídia em Supabase Storage.

## Como rodar

Use Node.js 22.13 ou superior. Crie um arquivo `.env` ao lado de `package.json` com a variável `DELMAR_ADMIN_PASSWORD`. Uma senha definida no terminal tem prioridade sobre a do arquivo.

```sh
npm start
```

Abra http://127.0.0.1:3000 para ver o mural e use `/admin` no ambiente local para abrir o painel.

### Banco e mídia

Sem `SUPABASE_URL` e `SUPABASE_SECRET_KEY`, o servidor usa SQLite. Os dados locais ficam em `data/mural.sqlite` e `data/media/`. Para fazer backup local, copie a pasta `data/` com o servidor desligado.

Para usar Supabase, configure as duas variáveis no ambiente do servidor. O projeto requer as tabelas de `supabase/migrations/` e o bucket privado `delmar-media`. A Vercel usa esse modo de armazenamento. Mantenha a senha e a chave secreta fora do Git.

Os formatos aceitos são JPEG, PNG, WebP, MP4 e WebM. Na configuração documentada para Supabase, o limite é de 50 MB por envio. Para vídeos, MP4 com H.264 e áudio AAC é uma opção para reprodução no navegador.

### Identidade visual

O mural e o painel compartilham o logotipo. Salve-o como `public/logo-delmar.png`, `public/logo-delmar.jpg` ou `public/logo-delmar.jpeg`.

## Validação

```sh
node --check server.js
```

Com a aplicação em execução, confira a abertura do mural, a listagem de ações em `/api/acoes` e a configuração da capa em `/api/capa`.
