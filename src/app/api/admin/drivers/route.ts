import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

type VerifyAdminResult =
  | { ok: true; adminClient: SupabaseClient; callerId: string }
  | { ok: false; errorResponse: NextResponse };

async function verifyAdminRequest(request: Request): Promise<VerifyAdminResult> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';

  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: 'Supabase no está configurado en el servidor.' },
        { status: 500 }
      ),
    };
  }

  if (!serviceRoleKey) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        {
          error:
            'Falta configurar SUPABASE_SERVICE_ROLE_KEY en Vercel (la Secret key de Supabase) para gestionar cuentas desde el panel.',
        },
        { status: 500 }
      ),
    };
  }

  const authHeader = request.headers.get('authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: 'Sesión no autorizada.' },
        { status: 401 }
      ),
    };
  }

  const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await anonClient.auth.getUser(
    token
  );
  if (userErr || !userData.user) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: 'Tu sesión expiró. Vuelve a iniciar sesión.' },
        { status: 401 }
      ),
    };
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Verificar que quien solicita es administrador activo
  const { data: callerProfile, error: callerErr } = await adminClient
    .from('profiles')
    .select('role, is_active')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (
    callerErr ||
    callerProfile?.role !== 'admin' ||
    callerProfile?.is_active === false
  ) {
    return {
      ok: false,
      errorResponse: NextResponse.json(
        { error: 'Solo los administradores activos pueden gestionar usuarios.' },
        { status: 403 }
      ),
    };
  }

  return { ok: true, adminClient, callerId: userData.user.id };
}

export async function GET(request: Request) {
  try {
    const verified = await verifyAdminRequest(request);
    if (!verified.ok) {
      return verified.errorResponse;
    }

    const { adminClient } = verified;
    const emailsById: Record<string, string> = {};

    for (let page = 1; page <= 5; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({
        page,
        perPage: 1000,
      });

      if (error) {
        return NextResponse.json(
          { error: error.message || 'No fue posible consultar correos.' },
          { status: 500 }
        );
      }

      const users = data?.users || [];
      for (const user of users) {
        if (user.id && user.email) {
          emailsById[user.id] = user.email;
        }
      }

      if (users.length < 1000) {
        break;
      }
    }

    return NextResponse.json({ emailsById });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Error inesperado al consultar correos.',
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const verified = await verifyAdminRequest(request);
    if (!verified.ok) {
      return verified.errorResponse;
    }

    const { adminClient } = verified;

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

export async function PATCH(request: Request) {
  try {
    const verified = await verifyAdminRequest(request);
    if (!verified.ok) {
      return verified.errorResponse;
    }

    const { adminClient } = verified;

    const body = (await request.json()) as {
      driverId?: string;
      email?: string;
      password?: string;
    };

    const driverId = body.driverId?.trim() || '';
    if (!driverId) {
      return NextResponse.json(
        { error: 'Falta identificar el repartidor.' },
        { status: 400 }
      );
    }

    const { data: targetProfile, error: targetErr } = await adminClient
      .from('profiles')
      .select('id, role')
      .eq('id', driverId)
      .maybeSingle();

    if (targetErr || !targetProfile) {
      return NextResponse.json(
        { error: 'Repartidor no encontrado.' },
        { status: 404 }
      );
    }

    if (targetProfile.role !== 'driver') {
      return NextResponse.json(
        { error: 'Solo se pueden editar credenciales de repartidores aquí.' },
        { status: 403 }
      );
    }

    const hasEmail = typeof body.email === 'string' && body.email.trim().length > 0;
    const hasPassword =
      typeof body.password === 'string' && body.password.length > 0;

    if (!hasEmail && !hasPassword) {
      return NextResponse.json(
        { error: 'Indica un nuevo correo o una nueva contraseña.' },
        { status: 400 }
      );
    }

    const updatePayload: {
      email?: string;
      email_confirm?: boolean;
      password?: string;
    } = {};

    if (hasEmail) {
      const cleanEmail = body.email!.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return NextResponse.json(
          { error: 'Ingresa un correo electrónico válido.' },
          { status: 400 }
        );
      }
      updatePayload.email = cleanEmail;
      updatePayload.email_confirm = true;
    }

    if (hasPassword) {
      if (body.password!.length < 6) {
        return NextResponse.json(
          { error: 'La nueva contraseña debe tener al menos 6 caracteres.' },
          { status: 400 }
        );
      }
      updatePayload.password = body.password!;
    }

    const { data: updatedAuth, error: updateErr } =
      await adminClient.auth.admin.updateUserById(driverId, updatePayload);

    if (updateErr || !updatedAuth.user) {
      return NextResponse.json(
        {
          error:
            updateErr?.message ||
            'No fue posible actualizar las credenciales del repartidor.',
        },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      driverId,
      email: updatedAuth.user.email ?? null,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Error inesperado al actualizar credenciales.',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const verified = await verifyAdminRequest(request);
    if (!verified.ok) {
      return verified.errorResponse;
    }

    const { adminClient, callerId } = verified;
    const url = new URL(request.url);
    const queryUserId = url.searchParams.get('userId')?.trim() || '';
    const queryRole = url.searchParams.get('role');

    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      role?: 'admin' | 'driver';
    };

    const userId =
      (typeof body.userId === 'string' ? body.userId.trim() : '') ||
      queryUserId;
    const requestedRole =
      body.role === 'admin' || body.role === 'driver'
        ? body.role
        : queryRole === 'admin' || queryRole === 'driver'
          ? queryRole
          : undefined;

    if (!userId) {
      return NextResponse.json(
        { error: 'Falta identificar el usuario a eliminar.' },
        { status: 400 }
      );
    }

    if (userId === callerId) {
      return NextResponse.json(
        {
          error:
            'No puedes eliminar tu propia cuenta mientras tienes sesión iniciada.',
        },
        { status: 400 }
      );
    }

    const { data: targetProfile, error: targetErr } = await adminClient
      .from('profiles')
      .select('id, full_name, role, is_active')
      .eq('id', userId)
      .maybeSingle();

    if (targetErr || !targetProfile) {
      return NextResponse.json(
        { error: 'Usuario no encontrado.' },
        { status: 404 }
      );
    }

    if (requestedRole && targetProfile.role !== requestedRole) {
      return NextResponse.json(
        { error: 'El rol del usuario no coincide con la solicitud.' },
        { status: 400 }
      );
    }

    if (targetProfile.role === 'admin') {
      const { count: remainingActiveAdmins, error: countErr } =
        await adminClient
          .from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('role', 'admin')
          .eq('is_active', true)
          .neq('id', userId);

      if (countErr) {
        return NextResponse.json(
          { error: 'No se pudo verificar el resto de administradores.' },
          { status: 500 }
        );
      }

      if ((remainingActiveAdmins ?? 0) < 1) {
        return NextResponse.json(
          { error: 'Debe quedar al menos un administrador activo en la central.' },
          { status: 400 }
        );
      }
    } else if (targetProfile.role === 'driver') {
      const { data: activeOrder } = await adminClient
        .from('orders')
        .select('id, order_code')
        .eq('driver_id', userId)
        .in('status', ['accepted', 'picked_up'])
        .limit(1)
        .maybeSingle();

      if (activeOrder) {
        const orderCode =
          typeof (activeOrder as { order_code?: string }).order_code === 'string'
            ? (activeOrder as { order_code: string }).order_code
            : 'activo';
        return NextResponse.json(
          {
            error: `Este repartidor tiene el pedido ${orderCode} en curso. Primero libéralo, reasígnalo o finalízalo antes de eliminarlo.`,
          },
          { status: 409 }
        );
      }
    }

    const { error: authDeleteErr } = await adminClient.auth.admin.deleteUser(
      userId
    );
    if (
      authDeleteErr &&
      !/not\s+found/i.test(authDeleteErr.message || '')
    ) {
      return NextResponse.json(
        {
          error:
            authDeleteErr.message ||
            'No fue posible eliminar la cuenta de acceso del usuario.',
        },
        { status: 500 }
      );
    }

    const { error: profileDeleteErr } = await adminClient
      .from('profiles')
      .delete()
      .eq('id', userId);

    if (profileDeleteErr) {
      return NextResponse.json(
        {
          error:
            profileDeleteErr.message ||
            'No fue posible eliminar el perfil del usuario.',
        },
        { status: 500 }
      );
    }

    if (targetProfile.role === 'driver') {
      try {
        const { data: activitySetting } = await adminClient
          .from('app_settings')
          .select('value')
          .eq('key', 'driver_activity_state')
          .maybeSingle();

        const rawVal = (activitySetting as { value?: unknown } | null)?.value;
        if (rawVal && typeof rawVal === 'object' && !Array.isArray(rawVal)) {
          const mapCopy = { ...(rawVal as Record<string, unknown>) };
          if (userId in mapCopy) {
            delete mapCopy[userId];
            await adminClient.from('app_settings').upsert(
              {
                key: 'driver_activity_state',
                value: mapCopy,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'key' }
            );
          }
        }
      } catch {
        // Limpieza no bloqueante de actividad
      }
    }

    return NextResponse.json({
      ok: true,
      deletedId: userId,
      role: targetProfile.role,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Error inesperado al eliminar el usuario.',
      },
      { status: 500 }
    );
  }
}
