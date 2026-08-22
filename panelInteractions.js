const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ChannelType,
  EmbedBuilder
} = require('discord.js');
const store = require('./store');
const { isAdmin } = require('./vender');
const { buildPanelEmbed, buildPanelRows } = require('./painel');
const { categoryEmbed, categoryPanelComponents } = require('./embeds');

/**
 * Posta (ou atualiza, se já existir) o painel fixo de UMA categoria no canal
 * definido para ela. Se a categoria mudar de canal, o painel antigo é
 * removido e um novo é criado no canal novo.
 */
async function postOrUpdateCategoryPanel(client, catId) {
  const cat = store.getCategory(catId);
  if (!cat || !cat.channelId) return;

  const channel = await client.channels.fetch(cat.channelId).catch(() => null);
  if (!channel) throw new Error('Canal não encontrado ou sem acesso.');

  const payload = { embeds: [categoryEmbed(cat)], components: categoryPanelComponents(catId) };
  const existing = store.listLivePanels().find((p) => p.kind === 'category' && p.catId === catId);

  if (existing) {
    if (existing.channelId === cat.channelId) {
      try {
        const msg = await channel.messages.fetch(existing.messageId);
        await msg.edit(payload);
        return;
      } catch {
        store.removeLivePanel(existing.messageId);
      }
    } else {
      try {
        const oldChannel = await client.channels.fetch(existing.channelId).catch(() => null);
        const oldMsg = oldChannel ? await oldChannel.messages.fetch(existing.messageId).catch(() => null) : null;
        if (oldMsg) await oldMsg.delete().catch(() => {});
      } finally {
        store.removeLivePanel(existing.messageId);
      }
    }
  }

  const sent = await channel.send(payload);
  store.addLivePanel({ channelId: channel.id, messageId: sent.id, kind: 'category', catId });
}

function notAdminReply(interaction) {
  return interaction.reply({ content: '❌ Você não tem permissão para usar isso.', ephemeral: true });
}

// ---------- Paginação de menus (Discord limita a 25 opções por menu) ----------
function pagerRow(prevId, nextId, page, totalPages) {
  if (totalPages <= 1) return null;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(prevId).setLabel('◀️ Anterior').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
    new ButtonBuilder().setCustomId('pg_info_panel').setLabel(`Página ${page + 1}/${totalPages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(nextId).setLabel('Próxima ▶️').setStyle(ButtonStyle.Secondary).setDisabled(page >= totalPages - 1)
  );
}

function buildCatPickerComponents(selectCustomId, page) {
  const cats = store.listCategories();
  const { pageItems, page: p, totalPages } = store.paginate(cats, page);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(selectCustomId)
    .setPlaceholder('Selecione a categoria')
    .addOptions(pageItems.map((c) => ({ label: c.name, value: c.id, emoji: c.emoji, description: `${c.products.length} produto(s)` })));
  const rows = [new ActionRowBuilder().addComponents(menu)];
  const pager = pagerRow(`pg_panelcat:${selectCustomId}:${p - 1}`, `pg_panelcat:${selectCustomId}:${p + 1}`, p, totalPages);
  if (pager) rows.push(pager);
  return rows;
}

function buildProdPickerComponents(selectCustomIdBase, catId, page) {
  const cat = store.getCategory(catId);
  if (!cat) return null;
  const { pageItems, page: p, totalPages } = store.paginate(cat.products, page);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`${selectCustomIdBase}:${catId}`)
    .setPlaceholder('Selecione o produto')
    .addOptions(pageItems.map((prod) => ({ label: prod.name, value: prod.id, description: `R$ ${prod.price.toFixed(2)} • estoque: ${prod.stock.length}` })));
  const rows = [new ActionRowBuilder().addComponents(menu)];
  const pager = pagerRow(
    `pg_panelprod:${selectCustomIdBase}:${catId}:${p - 1}`,
    `pg_panelprod:${selectCustomIdBase}:${catId}:${p + 1}`,
    p,
    totalPages
  );
  if (pager) rows.push(pager);
  return rows;
}

async function handle(interaction) {
  const id = interaction.customId;

  // Todas as interações do painel exigem admin
  if (!interaction.member || !isAdmin(interaction.member)) {
    if (id.startsWith('panel_')) return notAdminReply(interaction);
  }

  // ---------- BOTÕES DE PAGINAÇÃO ----------
  if (id.startsWith('pg_panelcat:')) {
    const parts = id.split(':');
    const page = Number(parts.pop());
    const selectCustomId = parts.slice(1).join(':');
    return interaction.update({ components: buildCatPickerComponents(selectCustomId, page) });
  }
  if (id.startsWith('pg_panelprod:')) {
    const parts = id.split(':');
    const page = Number(parts.pop());
    const catId = parts.pop();
    const selectCustomIdBase = parts.slice(1).join(':');
    return interaction.update({ components: buildProdPickerComponents(selectCustomIdBase, catId, page) });
  }

  // ---------- BOTÕES PRINCIPAIS ----------
  if (id === 'panel_refresh') {
    await interaction.update({ embeds: [buildPanelEmbed()], components: buildPanelRows() });
    return;
  }

  if (id === 'panel_pix') {
    const menu = new StringSelectMenuBuilder()
      .setCustomId('panel_pix_type_select')
      .setPlaceholder('Qual o tipo da sua chave Pix?')
      .addOptions(
        { label: 'CPF', value: 'cpf', emoji: '🪪', description: 'Somente números, 11 dígitos' },
        { label: 'CNPJ', value: 'cnpj', emoji: '🏢', description: 'Somente números, 14 dígitos' },
        { label: 'E-mail', value: 'email', emoji: '📧', description: 'O e-mail cadastrado no seu banco' },
        { label: 'Telefone', value: 'telefone', emoji: '📱', description: 'DDD + número, sem +55' },
        { label: 'Chave aleatória', value: 'aleatoria', emoji: '🎲', description: 'Código gerado pelo banco (UUID)' }
      );
    return interaction.reply({
      content:
        '🔑 Selecione o **tipo** da sua chave Pix.\n' +
        'Isso evita o erro mais comum ("chave não existe" no app de quem paga), que geralmente é a chave digitada no formato errado.',
      components: [new ActionRowBuilder().addComponents(menu)],
      ephemeral: true
    });
  }

  if (id === 'panel_pix_type_select') {
    const type = interaction.values[0];
    const cfg = store.getConfig();

    const info = {
      cpf: { label: 'CPF (somente números)', placeholder: 'Ex: 12345678900' },
      cnpj: { label: 'CNPJ (somente números)', placeholder: 'Ex: 12345678000199' },
      email: { label: 'E-mail cadastrado no banco', placeholder: 'Ex: seuemail@banco.com' },
      telefone: { label: 'Telefone com DDD (sem +55)', placeholder: 'Ex: 11999999999' },
      aleatoria: { label: 'Chave aleatória (UUID do banco)', placeholder: 'Ex: 123e4567-e89b-12d3-a456-426614174000' }
    }[type];

    const modal = new ModalBuilder().setCustomId(`panel_pix_modal:${type}`).setTitle('Configurar chave Pix');

    const keyInput = new TextInputBuilder()
      .setCustomId('pix_key')
      .setLabel(info.label)
      .setStyle(TextInputStyle.Short)
      .setPlaceholder(info.placeholder)
      .setValue(cfg.pix.keyType === type ? cfg.pix.key || '' : '')
      .setRequired(true);

    const nameInput = new TextInputBuilder()
      .setCustomId('pix_name')
      .setLabel('Nome do recebedor (máx 25 caracteres)')
      .setStyle(TextInputStyle.Short)
      .setValue(cfg.pix.merchantName || '')
      .setMaxLength(25)
      .setRequired(true);

    const cityInput = new TextInputBuilder()
      .setCustomId('pix_city')
      .setLabel('Cidade do recebedor (máx 15 caracteres)')
      .setStyle(TextInputStyle.Short)
      .setValue(cfg.pix.merchantCity || '')
      .setMaxLength(15)
      .setRequired(true);

    modal.addComponents(
      new ActionRowBuilder().addComponents(keyInput),
      new ActionRowBuilder().addComponents(nameInput),
      new ActionRowBuilder().addComponents(cityInput)
    );
    return interaction.showModal(modal);
  }

  if (id === 'panel_customize') {
    const cfg = store.getConfig();
    const modal = new ModalBuilder().setCustomId('panel_customize_modal').setTitle('Personalizar painel de vendas');

    const titleInput = new TextInputBuilder()
      .setCustomId('c_title')
      .setLabel('Título do painel')
      .setStyle(TextInputStyle.Short)
      .setValue(cfg.panel.title)
      .setRequired(true);

    const descInput = new TextInputBuilder()
      .setCustomId('c_desc')
      .setLabel('Descrição do painel')
      .setStyle(TextInputStyle.Paragraph)
      .setValue(cfg.panel.description)
      .setRequired(true);

    const colorInput = new TextInputBuilder()
      .setCustomId('c_color')
      .setLabel('Cor do embed (hex, ex: #00B0F4)')
      .setStyle(TextInputStyle.Short)
      .setValue(cfg.embedColor)
      .setRequired(false);

    const imageInput = new TextInputBuilder()
      .setCustomId('c_image')
      .setLabel('URL da imagem grande (opcional)')
      .setStyle(TextInputStyle.Short)
      .setValue(cfg.panel.image || '')
      .setRequired(false);

    const thumbInput = new TextInputBuilder()
      .setCustomId('c_thumb')
      .setLabel('URL da thumbnail (opcional)')
      .setStyle(TextInputStyle.Short)
      .setValue(cfg.panel.thumbnail || '')
      .setRequired(false);

    modal.addComponents(
      new ActionRowBuilder().addComponents(titleInput),
      new ActionRowBuilder().addComponents(descInput),
      new ActionRowBuilder().addComponents(colorInput),
      new ActionRowBuilder().addComponents(imageInput),
      new ActionRowBuilder().addComponents(thumbInput)
    );
    return interaction.showModal(modal);
  }

  if (id === 'panel_channels') {
    const row = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('panel_channel_select')
        .setPlaceholder('Selecione o canal de logs de pedidos')
        .addChannelTypes(ChannelType.GuildText)
    );
    return interaction.reply({ content: 'Selecione o canal onde os pedidos e aprovações serão enviados:', components: [row], ephemeral: true });
  }

  if (id === 'panel_ticketcat') {
    const row = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('panel_ticketcat_select')
        .setPlaceholder('Selecione a categoria onde os canais de pedido serão criados')
        .addChannelTypes(ChannelType.GuildCategory)
    );
    return interaction.reply({
      content: '🎫 Selecione a **categoria de canais** (não confundir com categoria de produtos) onde cada pedido vai abrir um canal novo:',
      components: [row],
      ephemeral: true
    });
  }

  if (id === 'panel_adminrole') {
    const row = new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder().setCustomId('panel_role_select').setPlaceholder('Selecione o cargo administrador da loja')
    );
    return interaction.reply({ content: 'Selecione o cargo que poderá gerenciar a loja (além de Administradores):', components: [row], ephemeral: true });
  }

  // ---------- CATEGORIAS ----------
  if (id === 'panel_categories') {
    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('panel_cat_create').setLabel('Criar categoria').setEmoji('➕').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('panel_cat_edit').setLabel('Editar categoria').setEmoji('✏️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('panel_cat_delete').setLabel('Excluir categoria').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
    );
    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('panel_cat_channel').setLabel('Canal da categoria').setEmoji('📺').setStyle(ButtonStyle.Secondary)
    );
    return interaction.reply({
      content: '📁 Gerenciamento de categorias:\n📺 Use **Canal da categoria** para postar cada categoria em um canal separado do servidor (o painel dela se atualiza sozinho ali).',
      components: [row1, row2],
      ephemeral: true
    });
  }

  if (id === 'panel_cat_channel') {
    const cats = store.listCategories();
    if (cats.length === 0) {
      return interaction.reply({ content: '⚠️ Não há categorias cadastradas ainda.', ephemeral: true });
    }
    return interaction.reply({
      content: '📺 Selecione a categoria para definir (ou trocar) o canal onde ela será postada:',
      components: buildCatPickerComponents('panel_cat_pickchannel', 0),
      ephemeral: true
    });
  }

  if (id === 'panel_cat_pickchannel') {
    const catId = interaction.values[0];
    const cat = store.getCategory(catId);
    if (!cat) return interaction.update({ content: '❌ Categoria não encontrada.', components: [] });

    const row = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId(`panel_cat_channel_select:${catId}`)
        .setPlaceholder(`Canal para postar "${cat.name}"`)
        .addChannelTypes(ChannelType.GuildText)
    );
    return interaction.update({
      content: `📺 Selecione o canal onde a categoria **${cat.emoji} ${cat.name}** será postada (o painel de compra dela vai aparecer lá):`,
      components: [row]
    });
  }

  if (id === 'panel_cat_create') {
    const modal = new ModalBuilder().setCustomId('panel_cat_create_modal').setTitle('Criar nova categoria');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('cat_name').setLabel('Nome da categoria').setStyle(TextInputStyle.Short).setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('cat_emoji').setLabel('Emoji (ex: 🎮)').setStyle(TextInputStyle.Short).setRequired(false)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('cat_desc').setLabel('Descrição').setStyle(TextInputStyle.Paragraph).setRequired(false)
      )
    );
    return interaction.showModal(modal);
  }

  if (id === 'panel_cat_edit' || id === 'panel_cat_delete') {
    const cats = store.listCategories();
    if (cats.length === 0) {
      return interaction.reply({ content: '⚠️ Não há categorias cadastradas ainda.', ephemeral: true });
    }
    const action = id === 'panel_cat_edit' ? 'panel_cat_pickedit' : 'panel_cat_pickdelete';
    return interaction.reply({ content: 'Selecione a categoria:', components: buildCatPickerComponents(action, 0), ephemeral: true });
  }

  if (id === 'panel_cat_pickedit') {
    const catId = interaction.values[0];
    const cat = store.getCategory(catId);
    if (!cat) return interaction.update({ content: '❌ Categoria não encontrada.', components: [] });

    const modal = new ModalBuilder().setCustomId(`panel_cat_edit_modal:${catId}`).setTitle('Editar categoria');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('cat_name').setLabel('Nome da categoria').setStyle(TextInputStyle.Short).setValue(cat.name).setRequired(false)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('cat_emoji').setLabel('Emoji').setStyle(TextInputStyle.Short).setValue(cat.emoji).setRequired(false)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('cat_desc').setLabel('Descrição').setStyle(TextInputStyle.Paragraph).setValue(cat.description).setRequired(false)
      )
    );
    return interaction.showModal(modal);
  }

  if (id === 'panel_cat_pickdelete') {
    const catId = interaction.values[0];
    const cat = store.getCategory(catId);
    if (!cat) return interaction.update({ content: '❌ Categoria não encontrada.', components: [] });
    store.deleteCategory(catId);
    return interaction.update({ content: `🗑️ Categoria **${cat.name}** excluída com sucesso (junto com seus produtos).`, components: [] });
  }

  // ---------- PRODUTOS ----------
  if (id === 'panel_products') {
    const cats = store.listCategories();
    if (cats.length === 0) {
      return interaction.reply({ content: '⚠️ Crie uma categoria antes de adicionar produtos.', ephemeral: true });
    }
    return interaction.reply({ content: '📦 Selecione a categoria para gerenciar os produtos:', components: buildCatPickerComponents('panel_prod_pickcat', 0), ephemeral: true });
  }

  if (id === 'panel_prod_pickcat') {
    const catId = interaction.values[0];
    const cat = store.getCategory(catId);
    if (!cat) return interaction.update({ content: '❌ Categoria não encontrada.', components: [] });

    const embed = new EmbedBuilder()
      .setTitle(`📦 Produtos — ${cat.emoji} ${cat.name}`)
      .setDescription(
        cat.products.length
          ? cat.products.map((p) => `**${p.name}** — R$ ${p.price.toFixed(2)} • estoque: ${p.stock.length}`).join('\n')
          : 'Nenhum produto cadastrado.'
      )
      .setColor(store.getConfig().embedColor);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`prod_add:${catId}`).setLabel('Adicionar').setEmoji('➕').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`prod_edit:${catId}`).setLabel('Editar').setEmoji('✏️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`prod_stock:${catId}`).setLabel('Add. Estoque').setEmoji('📥').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`prod_del:${catId}`).setLabel('Excluir').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
    );
    return interaction.update({ content: null, embeds: [embed], components: [row] });
  }

  if (id.startsWith('prod_add:')) {
    const catId = id.split(':')[1];
    const modal = new ModalBuilder().setCustomId(`panel_prod_add_modal:${catId}`).setTitle('Adicionar produto');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('p_name').setLabel('Nome do produto').setStyle(TextInputStyle.Short).setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('p_price').setLabel('Preço (ex: 10.50)').setStyle(TextInputStyle.Short).setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('p_desc').setLabel('Descrição').setStyle(TextInputStyle.Paragraph).setRequired(false)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('p_stock')
          .setLabel('Estoque inicial (1 item por linha, opcional)')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(false)
      )
    );
    return interaction.showModal(modal);
  }

  if (id.startsWith('prod_edit:') || id.startsWith('prod_del:') || id.startsWith('prod_stock:')) {
    const [action, catId] = id.split(':');
    const cat = store.getCategory(catId);
    if (!cat || cat.products.length === 0) {
      return interaction.reply({ content: '⚠️ Não há produtos nessa categoria.', ephemeral: true });
    }
    const nextStep = { prod_edit: 'panel_prod_pickedit', prod_del: 'panel_prod_pickdelete', prod_stock: 'panel_prod_pickstock' }[action];
    return interaction.reply({ content: 'Selecione o produto:', components: buildProdPickerComponents(nextStep, catId, 0), ephemeral: true });
  }

  if (id.startsWith('panel_prod_pickedit:')) {
    const catId = id.split(':')[1];
    const prodId = interaction.values[0];
    const product = store.getProduct(catId, prodId);
    if (!product) return interaction.update({ content: '❌ Produto não encontrado.', components: [] });

    const modal = new ModalBuilder().setCustomId(`panel_prod_edit_modal:${catId}:${prodId}`).setTitle('Editar produto');
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('p_name').setLabel('Nome').setStyle(TextInputStyle.Short).setValue(product.name).setRequired(false)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('p_price').setLabel('Preço').setStyle(TextInputStyle.Short).setValue(String(product.price)).setRequired(false)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('p_desc').setLabel('Descrição').setStyle(TextInputStyle.Paragraph).setValue(product.description).setRequired(false)
      )
    );
    return interaction.showModal(modal);
  }

  if (id.startsWith('panel_prod_pickdelete:')) {
    const catId = id.split(':')[1];
    const prodId = interaction.values[0];
    const product = store.getProduct(catId, prodId);
    if (!product) return interaction.update({ content: '❌ Produto não encontrado.', components: [] });
    store.deleteProduct(catId, prodId);
    return interaction.update({ content: `🗑️ Produto **${product.name}** excluído com sucesso.`, components: [] });
  }

  if (id.startsWith('panel_prod_pickstock:')) {
    const catId = id.split(':')[1];
    const prodId = interaction.values[0];
    const product = store.getProduct(catId, prodId);
    if (!product) return interaction.update({ content: '❌ Produto não encontrado.', components: [] });

    const modal = new ModalBuilder().setCustomId(`panel_prod_stock_modal:${catId}:${prodId}`).setTitle(`Adicionar estoque — ${product.name}`);
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('stock_items')
          .setLabel('1 item por linha (conta, chave, código, etc.)')
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
      )
    );
    return interaction.showModal(modal);
  }
}

// ---------- SUBMIT DE MODAIS ----------
async function handleModal(interaction) {
  const id = interaction.customId;

  if (!isAdmin(interaction.member)) return notAdminReply(interaction);

  if (id.startsWith('panel_pix_modal:')) {
    const type = id.split(':')[1];
    let key = interaction.fields.getTextInputValue('pix_key').trim();
    const name = interaction.fields.getTextInputValue('pix_name').trim();
    const city = interaction.fields.getTextInputValue('pix_city').trim();

    if (type === 'cpf') {
      key = key.replace(/\D/g, '');
      if (key.length !== 11) {
        return interaction.reply({ content: '❌ CPF inválido. Digite os 11 números do CPF, sem pontos ou traços.', ephemeral: true });
      }
    } else if (type === 'cnpj') {
      key = key.replace(/\D/g, '');
      if (key.length !== 14) {
        return interaction.reply({ content: '❌ CNPJ inválido. Digite os 14 números do CNPJ, sem pontos, barra ou traço.', ephemeral: true });
      }
    } else if (type === 'telefone') {
      let digits = key.replace(/\D/g, '');
      if (digits.startsWith('55') && digits.length > 11) digits = digits.slice(2);
      if (digits.length !== 10 && digits.length !== 11) {
        return interaction.reply({ content: '❌ Telefone inválido. Digite DDD + número, ex: `11999999999` (sem +55).', ephemeral: true });
      }
      key = `+55${digits}`;
    } else if (type === 'email') {
      key = key.toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key)) {
        return interaction.reply({ content: '❌ E-mail inválido. Confira se digitou certinho.', ephemeral: true });
      }
    } else if (type === 'aleatoria') {
      key = key.toLowerCase();
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
      if (!uuidRegex.test(key)) {
        return interaction.reply({
          content:
            '❌ Chave aleatória inválida. Ela precisa ter o formato `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`.\n' +
            'Copie exatamente como aparece no app do seu banco (Área Pix → Minhas chaves).',
          ephemeral: true
        });
      }
    }

    store.updateConfig((cfg) => {
      cfg.pix.key = key;
      cfg.pix.keyType = type;
      cfg.pix.merchantName = name;
      cfg.pix.merchantCity = city;
    });

    return interaction.reply({
      content:
        `✅ Chave Pix atualizada: \`${key}\` (${type}).\n\n` +
        '⚠️ Essa chave precisa estar **ativa e cadastrada de verdade** no seu banco. Se quem for pagar continuar vendo "chave não encontrada", ' +
        'abra o app do seu próprio banco em Área Pix → Minhas chaves e confirme se é exatamente essa a chave ativa (copie de lá, não de memória).',
      ephemeral: true
    });
  }

  if (id === 'panel_customize_modal') {
    const title = interaction.fields.getTextInputValue('c_title');
    const desc = interaction.fields.getTextInputValue('c_desc');
    const color = interaction.fields.getTextInputValue('c_color');
    const image = interaction.fields.getTextInputValue('c_image');
    const thumb = interaction.fields.getTextInputValue('c_thumb');

    store.updateConfig((cfg) => {
      cfg.panel.title = title;
      cfg.panel.description = desc;
      if (color) cfg.embedColor = color;
      cfg.panel.image = image || '';
      cfg.panel.thumbnail = thumb || '';
    });
    return interaction.reply({ content: '✅ Painel personalizado com sucesso! Use `!vender` novamente para atualizar um painel já postado.', ephemeral: true });
  }

  if (id === 'panel_cat_create_modal') {
    const name = interaction.fields.getTextInputValue('cat_name');
    const emoji = interaction.fields.getTextInputValue('cat_emoji');
    const desc = interaction.fields.getTextInputValue('cat_desc');
    const cat = store.createCategory({ name, emoji, description: desc });
    return interaction.reply({ content: `✅ Categoria **${cat.emoji} ${cat.name}** criada com sucesso!`, ephemeral: true });
  }

  if (id.startsWith('panel_cat_edit_modal:')) {
    const catId = id.split(':')[1];
    const name = interaction.fields.getTextInputValue('cat_name');
    const emoji = interaction.fields.getTextInputValue('cat_emoji');
    const desc = interaction.fields.getTextInputValue('cat_desc');
    const cat = store.editCategory(catId, { name, emoji, description: desc });
    if (!cat) return interaction.reply({ content: '❌ Categoria não encontrada.', ephemeral: true });
    return interaction.reply({ content: `✅ Categoria atualizada para **${cat.emoji} ${cat.name}**.`, ephemeral: true });
  }

  if (id.startsWith('panel_prod_add_modal:')) {
    const catId = id.split(':')[1];
    const name = interaction.fields.getTextInputValue('p_name');
    const priceRaw = interaction.fields.getTextInputValue('p_price').replace(',', '.');
    const desc = interaction.fields.getTextInputValue('p_desc');
    const stockRaw = interaction.fields.getTextInputValue('p_stock');

    const price = Number(priceRaw);
    if (isNaN(price) || price <= 0) {
      return interaction.reply({ content: '❌ Preço inválido. Use apenas números, ex: `10.50`.', ephemeral: true });
    }
    const stock = stockRaw ? stockRaw.split('\n').map((s) => s.trim()).filter(Boolean) : [];
    const product = store.createProduct(catId, { name, price, description: desc, stock });
    if (!product) return interaction.reply({ content: '❌ Categoria não encontrada.', ephemeral: true });
    return interaction.reply({ content: `✅ Produto **${product.name}** adicionado com ${stock.length} item(ns) em estoque!`, ephemeral: true });
  }

  if (id.startsWith('panel_prod_edit_modal:')) {
    const [, catId, prodId] = id.split(':');
    const name = interaction.fields.getTextInputValue('p_name');
    const priceRaw = interaction.fields.getTextInputValue('p_price').replace(',', '.');
    const desc = interaction.fields.getTextInputValue('p_desc');
    const product = store.editProduct(catId, prodId, { name, price: priceRaw, description: desc });
    if (!product) return interaction.reply({ content: '❌ Produto não encontrado.', ephemeral: true });
    return interaction.reply({ content: `✅ Produto atualizado para **${product.name}**.`, ephemeral: true });
  }

  if (id.startsWith('panel_prod_stock_modal:')) {
    const [, catId, prodId] = id.split(':');
    const raw = interaction.fields.getTextInputValue('stock_items');
    const items = raw.split('\n').map((s) => s.trim()).filter(Boolean);
    const product = store.addStock(catId, prodId, items);
    if (!product) return interaction.reply({ content: '❌ Produto não encontrado.', ephemeral: true });
    return interaction.reply({ content: `✅ ${items.length} item(ns) adicionados ao estoque de **${product.name}**. Estoque atual: ${product.stock.length}.`, ephemeral: true });
  }
}

// ---------- SELECT MENUS NATIVOS (canal / cargo) ----------
async function handleSelect(interaction) {
  const id = interaction.customId;
  if (!isAdmin(interaction.member)) return notAdminReply(interaction);

  if (id === 'panel_channel_select') {
    const channelId = interaction.values[0];
    store.updateConfig((cfg) => {
      cfg.logChannelId = channelId;
    });
    return interaction.update({ content: `✅ Canal de logs definido para <#${channelId}>.`, components: [] });
  }

  if (id === 'panel_role_select') {
    const roleId = interaction.values[0];
    store.updateConfig((cfg) => {
      cfg.adminRoleId = roleId;
    });
    return interaction.update({ content: `✅ Cargo administrador da loja definido para <@&${roleId}>.`, components: [] });
  }

  if (id.startsWith('panel_cat_channel_select:')) {
    const catId = id.split(':')[1];
    const channelId = interaction.values[0];
    const cat = store.getCategory(catId);
    if (!cat) return interaction.update({ content: '❌ Categoria não encontrada.', components: [] });

    store.setCategoryChannel(catId, channelId);

    try {
      await postOrUpdateCategoryPanel(interaction.client, catId);
    } catch (err) {
      console.error('Erro ao postar painel da categoria:', err);
      return interaction.update({
        content: `⚠️ Canal definido para <#${channelId}>, mas não consegui postar o painel lá. Verifique se o bot tem permissão de **Ver Canal**, **Enviar Mensagens** e **Inserir Links** nesse canal.`,
        components: []
      });
    }

    return interaction.update({
      content: `✅ Categoria **${cat.emoji} ${cat.name}** agora tem seu próprio painel em <#${channelId}>.`,
      components: []
    });
  }

  if (id === 'panel_ticketcat_select') {
    const catId = interaction.values[0];
    store.updateConfig((cfg) => {
      cfg.ticketCategoryId = catId;
    });
    return interaction.update({ content: `✅ Categoria de pedidos definida para <#${catId}>. Cada compra vai abrir um canal novo ali dentro.`, components: [] });
  }
}

module.exports = { handle, handleModal, handleSelect };
