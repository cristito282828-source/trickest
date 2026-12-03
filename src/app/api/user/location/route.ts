import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import prisma from '@/app/lib/prisma';

export const dynamic = 'force-dynamic';

// GET - Obtener ubicación del usuario
export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const email = searchParams.get('email');

    if (email !== session.user.email) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 });
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        ciudad: true,
        departamento: true,
        estado: true,
        latitude: true,
        longitude: true,
        locationUpdatedAt: true,
        showOnMap: true,
      },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json(user);
  } catch (error) {
    const errorId = randomUUID();
    console.error(`[api/user/location][GET][${errorId}] Error obteniendo ubicación:`, error);
    return NextResponse.json({ error: 'Server error', errorId }, { status: 500 });
  }
}

// PUT - Actualizar ubicación del usuario
export async function PUT(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const body = await req.json();
    const { email, ciudad, departamento, estado, latitude, longitude, showOnMap } = body;

    // Verificar que el usuario solo pueda editar su propia ubicación
    if (email !== session.user.email) {
      return NextResponse.json({ error: 'Not authorized' }, { status: 403 });
    }

    if (
      latitude !== undefined &&
      latitude !== null &&
      (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90)
    ) {
      return NextResponse.json(
        { error: 'Latitude must be a valid coordinate' },
        { status: 400 }
      );
    }
    if (
      longitude !== undefined &&
      longitude !== null &&
      (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180)
    ) {
      return NextResponse.json(
        { error: 'Longitude must be a valid coordinate' },
        { status: 400 }
      );
    }

    // Construir objeto de actualización condicional
    const updateData: Prisma.UserUpdateInput = {};

    if (ciudad !== undefined) updateData.ciudad = ciudad || null;
    if (departamento !== undefined) updateData.departamento = departamento || null;
    if (estado !== undefined) updateData.estado = estado || null;
    if (latitude !== undefined) updateData.latitude = latitude ?? null;
    if (longitude !== undefined) updateData.longitude = longitude ?? null;
    if (latitude !== undefined || longitude !== undefined) {
      updateData.locationUpdatedAt =
        typeof latitude === 'number' && typeof longitude === 'number'
          ? new Date()
          : null;
    }
    if (showOnMap !== undefined) updateData.showOnMap = showOnMap;

    // Actualizar usuario
    const updatedUser = await prisma.user.update({
      where: { email },
      data: updateData,
      select: {
        id: true,
        email: true,
        ciudad: true,
        departamento: true,
        estado: true,
        latitude: true,
        longitude: true,
        locationUpdatedAt: true,
        showOnMap: true,
      },
    });

    return NextResponse.json({
      success: true,
      user: updatedUser,
    });
  } catch (error) {
    const errorId = randomUUID();
    console.error(`[api/user/location][PUT][${errorId}] Error actualizando ubicación:`, error);
    return NextResponse.json({ error: 'Server error', errorId }, { status: 500 });
  }
}
