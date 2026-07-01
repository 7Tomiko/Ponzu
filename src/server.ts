import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { PrismaClient } from '@prisma/client';

const app = express();
app.use(cors());
app.use(express.json());

app.use(express.static('public'));

const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

const prisma = new PrismaClient();

io.on('connection', (socket) => {
  console.log(`[+] Nouvelle connexion : ${socket.id}`);

  socket.on('join_room', async (roomName) => {
    socket.rooms.forEach(room => {
      if (room !== socket.id) socket.leave(room);
    });
    
    socket.join(roomName);
    console.log(`User ${socket.id} a rejoint : ${roomName}`);

    const historique = await prisma.message.findMany({
      where: { room: roomName },
      orderBy: { createdAt: 'asc' },
      take: 50
    });

    socket.emit('room_history', historique);
  });

  socket.on('send_message', async (data) => {
    const messageSauvegarde = await prisma.message.create({
      data: {
        room: data.room,
        pseudo: data.pseudo,
        text: data.text,
        imageUrl: data.imageUrl || null,
        avatar: data.avatar || "https://api.dicebear.com/7.x/bottts/svg?seed=" + data.pseudo
      }
    });

    io.to(data.room).emit('receive_message', {
      id: messageSauvegarde.id,
      pseudo: messageSauvegarde.pseudo,
      text: messageSauvegarde.text,
      imageUrl: messageSauvegarde.imageUrl,
      avatar: messageSauvegarde.avatar,
      timestamp: messageSauvegarde.createdAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    });

    if (data.room.startsWith('DM-')) {
      io.emit('dm_notification', {
        room: data.room,
        sender: messageSauvegarde.pseudo
      });
    }
  });

  socket.on('typing', (data) => {
    socket.to(data.room).emit('user_typing', { pseudo: data.pseudo, room: data.room });
  });

  socket.on('stop_typing', (data) => {
    socket.to(data.room).emit('user_stopped_typing', { pseudo: data.pseudo, room: data.room });
  });

  socket.on('edit_message', async (data) => {
    try {
      const messageModifie = await prisma.message.update({
        where: { id: data.id },
        data: { text: data.text, isEdited: true }
      });
      
      io.to(data.room).emit('message_edited', {
        id: messageModifie.id,
        text: messageModifie.text
      });
    } catch (error) {
      console.error("Erreur lors de la modification :", error);
    }
  });

  socket.on('delete_message', async (data) => {
    try {
      await prisma.message.delete({ where: { id: data.id } });
      io.to(data.room).emit('message_deleted', { id: data.id });
    } catch (error) {
      console.error("Erreur lors de la suppression :", error);
    }
  });

  socket.on('disconnect', () => {
    console.log(`[-] Déconnexion : ${socket.id}`);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Serveur actif sur le port ${PORT}`);
});