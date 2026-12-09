import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export async function POST(request: Request) {
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
    const supabaseAnonKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';

    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        { error: 'Supabase no está configurado en el servidor.' },
        { status: 500 }
      );
    }

    if (!serviceRoleKey) {
      return NextResponse.json(
        {
          error:
            'Falta configurar SUPABASE_SERVICE_ROLE_KEY en Vercel (la Secret key de Supabase) para crear cuentas desde el panel.',
        },
        { status: 500 }
      );
    }

    const authHeader = request.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return NextResponse.json(
        { error: 'Sesión no autorizada.' },
        { status: 401 }
      );
    }

    const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userErr } = await anonClient.auth.getUser(
      token
    );
    if (userErr || !userData.user) {
      return NextResponse.json(
        { error: 'Tu sesión expiró. Vuelve a iniciar sesión.' },
        { status: 401 }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Verificar que quien solicita es administrador
    const { data: callerProfile, error: callerErr } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', userData.user.id)
      .maybeSingle();

    if (callerErr || callerProfile?.role !== 'admin') {
      return NextResponse.json(
        { error: 'Solo los administradores pueden registrar usuarios.' },
        { status: 403 }
      );
    }

    const body = (await request.json()) as {
      role?: 'driver' | 'admin';
      full_name?: string;
      phone?: string | null;
      vehicle_plate?: string | null;
      commission_rate?: number;
      email?: string | null;
      password?: string;
    };

    const targetRole: 'driver' | 'admin' =
      body.role === 'admin' ? 'admin' : 'driver';
    const roleLabel =
      targetRole === 'admin' ? 'administrador' : 'repartidor';

    const fullName = body.full_name?.trim() || '';
    const email = body.email?.trim().toLowerCase() || '';
    const password = body.password || '';
    const phone = body.phone?.trim() || null;
    const vehiclePlate =
      targetRole === 'admin'
        ? null
        : body.vehicle_plate?.trim().toUpperCase() || null;
    const rawRate = Number(body.commission_rate ?? 0.2);
    const commissionRate =
      targetRole === 'admin'
        ? 0
        : rawRate > 1
        ? Math.min(1, Math.max(0, rawRate / 100))
        : Math.min(1, Math.max(0, rawRate));

    if (!fullName) {
      return NextResponse.json(
        { error: `Ingresa el nombre completo del ${roleLabel}.` },
        { status: 400 }
      );
    }

    if (!email || !email.includes('@')) {
      return NextResponse.json(
        {
          error: `Ingresa un correo electrónico válido para el ${roleLabel}.`,
        },
        { status: 400 }
      );
    }

    if (password.length < 6) {
      return NextResponse.json(
        { error: 'La contraseña debe tener al menos 6 caracteres.' },
        { status: 400 }
      );
    }

    const { data: createdAuth, error: createAuthErr } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: fullName,
          phone,
          role: targetRole,
          vehicle_plate: vehiclePlate,
          commission_rate: commissionRate,
        },
      });

    if (createAuthErr || !createdAuth.user) {
      return NextResponse.json(
        {
          error:
            createAuthErr?.message ||
            'No fue posible crear el usuario en Supabase Auth.',
        },
        { status: 400 }
      );
    }

    const { data: profileRow, error: profileErr } = await adminClient
      .from('profiles')
      .upsert(
        {
          id: createdAuth.user.id,
          full_name: fullName,
          phone,
          role: targetRole,
          vehicle_plate: vehiclePlate,
          is_online: false,
          commission_rate: commissionRate,
        },
        { onConflict: 'id' }
      )
      .select('*')
      .single();

    if (profileErr || !profileRow) {
      return NextResponse.json(
        {
          error:
            profileErr?.message ||
            'Usuario creado, pero no se pudo guardar su perfil.',
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      profile: {
        ...profileRow,
        email,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Error inesperado al registrar el usuario.',
      },
      { status: 500 }
    );
  }
}
