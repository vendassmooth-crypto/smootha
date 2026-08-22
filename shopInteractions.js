const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  EmbedBuilder,
  AttachmentBuilder,
  ChannelType,
  PermissionsBitField
} = require('discord.js');
const store = require('./store');
const { buildPixPayload, generateQrCodeBuffer } = require('./pix');
const { categoryEmbed, orderPixEmbed } = require('./embeds');
const { isAdmin } = require('./vender');

// ---------- Paginação de menus (Discord limita a 25 opções por menu) ----------
function pagerRow(prevId, nextId, page, totalPages) {
  if (totalPages <= 1) return null;
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(prevId).setLabel('◀️ Anterior').setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
    new ButtonBuilder().setCustomId('pg_info_shop').setLabel(`Página ${page + 1}/${totalPages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
    new ButtonBuilder().setCustomId(nextId).setLabel('Próxima ▶️').setStyle(ButtonStyle.Secondary).setDisabled(page >= totalPages - 1)
  );
}

function buildCatComponents(page) {
  const cats = store.listCategories();
  const { pageItems, page: p, totalPages } = store.paginate(cats, page);
  const menu = new StringSelectMenuBuilder()
    .setCustomId('shop_cat_select')
    .setPlaceholder('Selecione uma categoria')
    .addOptions(pageItems.map((c) => ({ label: c.name, value: c.id, emoji: c.emoji || undefined, description: `${c.products.length} produto(s)` })));
  const rows = [new ActionRowBuilder().addComponents(menu)];
  const pager = pagerRow(`pg_shopcat:${p - 1}`, `pg_shopcat:${p + 1}`, p, totalPages);
  if (pager) rows.push(pager);
  return rows;
}

function buildProdComponents(catId, page) {
  const cat = store.getCategory(catId);
  if (!cat) return null;
  const { pageItems, page: p, totalPages } = store.paginate(cat.products, page);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`shop_prod_select:${catId}`)
    .setPlaceholder('Selecione um produto')
    .addOptions(
      pageItems.map((prod) => ({
        label: `${prod.name} — R$ ${prod.price.toFixed(2)}`,
        value: prod.id,
        description: prod.stock.length > 0 ? `Estoque: ${prod.stock.length}` : 'Sem estoque no momento'
      }))
    );
  const rows = [new ActionRowBuilder().addComponents(menu)];
  const pager = pagerRow(`pg_shopprod:${catId}:${p - 1}`, `pg_shopprod:${catId}:${p + 1}`, p, totalPages);
  if (pager) rows.push(pager);
  return rows;
}

function closeChannelSoon(channel, seconds, text) {
  channel.send(`${text}\n🔒 Esse canal será fechado em ${seconds} segundos...`).catch(() => {});
  setTimeout(() => {
    channel.delete().catch(() => {});
  }, seconds * 1000);
}

async function createTicketChannel(interaction, cfg) {
  const safeName = `pedido-${interaction.user.username}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 90) || `pedido-${interaction.user.id}`;

  const overwrites = [
    { id: interaction.guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
    {
      id: interaction.user.id,
      allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory]
    },
    {
      id: interaction.client.user.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ManageChannels,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.EmbedLinks
      ]
    }
  ];
  if (cfg.adminRoleId) {
    overwrites.push({
      id: cfg.adminRoleId,
      allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory]
    });
  }

  return interaction.guild.channels.create({
    name: safeName,
    type: ChannelType.GuildText,
    parent: cfg.ticketCategoryId || null,
    permissionOverwrites: overwrites
  });
}

async function handle(interaction) {
  const id = interaction.customId;

  // ----- Botões de paginação -----
  if (id.startsWith('pg_shopcat:')) {
    const page = Number(id.split(':')[1]);
    return interaction.update({ content: '📁 Escolha uma categoria:', embeds: [], components: buildCatComponents(page) });
  }
  if (id.startsWith('pg_shopprod:')) {
    const [, catId, pageStr] = id.split(':');
    const cat = store.getCategory(catId);
    if (!cat) return interaction.update({ content: '❌ Categoria não encontrada.', embeds: [], components: [] });
    return interaction.update({ content: null, embeds: [categoryEmbed(cat)], components: buildProdComponents(catId, Number(pageStr)) });
  }

  // ----- Painel de categoria postado no canal dela: abre direto os produtos -----
  if (id.startsWith('shop_open_cat:')) {
    const catId = id.split(':')[1];
    const cat = store.getCategory(catId);
    if (!cat) return interaction.reply({ content: '❌ Categoria não encontrada.', ephemeral: true });
    if (cat.products.length === 0) {
      return interaction.reply({ content: `⚠️ A categoria **${cat.name}** ainda não tem produtos no momento.`, ephemeral: true });
    }
    return interaction.reply({ embeds: [categoryEmbed(cat)], components: buildProdComponents(catId, 0), ephemeral: true });
  }

  // ----- Abrir loja: escolher categoria -----
  if (id === 'shop_open') {
    const cats = store.listCategories();
    if (cats.length === 0) {
      return interaction.reply({ content: '⚠️ A loja ainda não possui categorias cadastradas.', ephemeral: true });
    }
    return interaction.reply({ content: '📁 Escolha uma categoria:', components: buildCatComponents(0), ephemeral: true });
  }

  // ----- Escolher produto dentro da categoria -----
  if (id === 'shop_cat_select') {
    const catId = interaction.values[0];
    const cat = store.getCategory(catId);
    if (!cat) return interaction.update({ content: '❌ Categoria não encontrada.', components: [] });
    if (cat.products.length === 0) {
      return interaction.update({ content: `⚠️ A categoria **${cat.name}** ainda não tem produtos.`, embeds: [], components: [] });
    }
    return interaction.update({ content: null, embeds: [categoryEmbed(cat)], components: buildProdComponents(catId, 0) });
  }

  // ----- Escolher produto → cria canal de pedido (ticket) com QR Code Pix -----
  if (id.startsWith('shop_prod_select:')) {
    const catId = id.split(':')[1];
    const prodId = interaction.values[0];
    const product = store.getProduct(catId, prodId);
    const cfg = store.getConfig();

    if (!product) return interaction.update({ content: '❌ Produto não encontrado.', embeds: [], components: [] });
    if (!cfg.pix.key) {
      return interaction.update({ content: '⚠️ A loja ainda não configurou uma chave Pix. Avise um administrador.', embeds: [], components: [] });
    }
    if (!cfg.ticketCategoryId) {
      return interaction.update({
        content: '⚠️ A loja ainda não configurou a categoria de canais de pedido. Peça a um administrador para configurar em `!painel` → 🎫 Categoria de Pedidos.',
        embeds: [],
        components: []
      });
    }
    if (product.stock.length === 0) {
      return interaction.update({ content: `⚠️ O produto **${product.name}** está sem estoque no momento.`, embeds: [], components: [] });
    }

    await interaction.update({ content: '⏳ Criando seu canal de pedido...', embeds: [], components: [] });

    let channel;
    try {
      channel = await createTicketChannel(interaction, cfg);
    } catch (err) {
      console.error('Erro ao criar canal de pedido:', err);
      return interaction.followUp({
        content: '❌ Não consegui criar o canal do pedido. Verifique se o bot tem permissão "Gerenciar Canais" e se a categoria de pedidos configurada é válida.',
        ephemeral: true
      });
    }

    const order = store.createOrder({
      buyerId: interaction.user.id,
      catId,
      prodId,
      price: product.price,
      productName: product.name
    });
    order.channelId = channel.id;
    store.updateOrder(order.id, { channelId: channel.id });

    let payload;
    try {
      payload = buildPixPayload({
        key: cfg.pix.key,
        merchantName: cfg.pix.merchantName,
        merchantCity: cfg.pix.merchantCity,
        amount: product.price,
        txid: order.id,
        description: product.name
      });
    } catch (err) {
      console.error('Erro ao gerar payload Pix:', err);
      await channel.send('❌ Erro ao gerar o Pix. Avise um administrador para revisar a chave Pix configurada.');
      return interaction.followUp({ content: `⚠️ Houve um erro ao gerar o Pix. Confira o canal ${channel} ou avise a staff.`, ephemeral: true });
    }

    const qrBuffer = await generateQrCodeBuffer(payload);
    const attachment = new AttachmentBuilder(qrBuffer, { name: 'pix-qrcode.png' });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`shop_paid:${order.id}`).setLabel('Já paguei').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`shop_cancel:${order.id}`).setLabel('Cancelar').setEmoji('✖️').setStyle(ButtonStyle.Danger)
    );

    await channel.send({
      content: `${interaction.user} bem-vindo ao seu pedido!`,
      embeds: [orderPixEmbed(order, payload)],
      files: [attachment],
      components: [row]
    });

    if (cfg.logChannelId) {
      const logChannel = await interaction.client.channels.fetch(cfg.logChannelId).catch(() => null);
      if (logChannel) {
        logChannel
          .send(`🆕 Novo pedido criado por <@${interaction.user.id}>: **${product.name}** — canal ${channel}`)
          .catch(() => {});
      }
    }

    return interaction.followUp({ content: `✅ Seu pedido foi criado em ${channel}!`, ephemeral: true });
  }

  // ----- Comprador avisa que pagou -----
  if (id.startsWith('shop_paid:')) {
    const orderId = id.split(':')[1];
    const order = store.getOrder(orderId);
    if (!order) return interaction.update({ content: '❌ Pedido não encontrado.', embeds: [], components: [] });
    if (order.buyerId !== interaction.user.id) {
      return interaction.reply({ content: '❌ Esse pedido não é seu.', ephemeral: true });
    }

    store.updateOrder(orderId, { status: 'em_analise' });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`shop_approve:${order.id}`).setLabel('Aprovar e entregar').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`shop_reject:${order.id}`).setLabel('Recusar').setEmoji('❌').setStyle(ButtonStyle.Danger)
    );

    await interaction.update({
      content: `⏳ **${interaction.user}** avisou que pagou! Aguardando aprovação da equipe.`,
      embeds: [],
      components: [row]
    });
    return;
  }

  // ----- Comprador cancela -----
  if (id.startsWith('shop_cancel:')) {
    const orderId = id.split(':')[1];
    const order = store.getOrder(orderId);
    if (order && order.buyerId !== interaction.user.id) {
      return interaction.reply({ content: '❌ Esse pedido não é seu.', ephemeral: true });
    }
    if (order) store.updateOrder(orderId, { status: 'cancelado' });

    await interaction.update({ content: '✖️ Pedido cancelado.', embeds: [], components: [] });
    if (interaction.channel) closeChannelSoon(interaction.channel, 10, '✖️ Pedido cancelado pelo comprador.');
    return;
  }

  // ----- Staff aprova pedido (entrega automática do estoque) -----
  if (id.startsWith('shop_approve:')) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Apenas a equipe pode aprovar pedidos.', ephemeral: true });
    }
    const orderId = id.split(':')[1];
    const order = store.getOrder(orderId);
    if (!order) return interaction.update({ content: '❌ Pedido não encontrado.', components: [] });

    const item = store.popStock(order.catId, order.prodId);
    if (!item) {
      await interaction.reply({ content: '⚠️ Sem estoque disponível para entregar. Adicione estoque e tente novamente.', ephemeral: true });
      return;
    }

    store.updateOrder(orderId, { status: 'aprovado' });

    const buyer = await interaction.client.users.fetch(order.buyerId).catch(() => null);
    if (buyer) {
      const dmEmbed = new EmbedBuilder()
        .setColor('#00C851')
        .setTitle('✅ Compra aprovada — Smooth Vendas')
        .setDescription(`Seu produto **${order.productName}** foi liberado!`)
        .addFields({ name: 'Conteúdo', value: `\`\`\`${item}\`\`\`` })
        .setFooter({ text: `Pedido #${order.id}` });
      await buyer.send({ embeds: [dmEmbed] }).catch(() => {});
    }

    await interaction.update({
      content: `✅ Pedido **#${order.id}** aprovado e entregue para <@${order.buyerId}> (verifique a DM).`,
      embeds: [],
      components: []
    });
    if (interaction.channel) closeChannelSoon(interaction.channel, 15, '✅ Pedido finalizado com sucesso.');
    return;
  }

  // ----- Staff recusa pedido -----
  if (id.startsWith('shop_reject:')) {
    if (!isAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Apenas a equipe pode recusar pedidos.', ephemeral: true });
    }
    const orderId = id.split(':')[1];
    const order = store.getOrder(orderId);
    if (!order) return interaction.update({ content: '❌ Pedido não encontrado.', components: [] });

    store.updateOrder(orderId, { status: 'recusado' });

    const buyer = await interaction.client.users.fetch(order.buyerId).catch(() => null);
    if (buyer) {
      await buyer
        .send(`❌ Seu pedido **${order.productName}** (#${order.id}) foi recusado. Entre em contato com a equipe se acredita que isso é um engano.`)
        .catch(() => {});
    }

    await interaction.update({ content: `❌ Pedido **#${order.id}** recusado.`, embeds: [], components: [] });
    if (interaction.channel) closeChannelSoon(interaction.channel, 15, '❌ Pedido recusado.');
    return;
  }
}

module.exports = { handle };
