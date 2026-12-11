/**
 * User Management Controller
 * Handles CRUD operations for user management
 */

const prisma = require('../config/prisma');
const bcrypt = require('bcryptjs');
const path = require('path');
const { generateToken, invalidateRoleCache } = require('../middlewares/auth');
const { DESA_PERMISSIONS, sanitizePermissionKeys } = require('../config/desaPermissions');
const { mustCompleteDesaProfile } = require('../config/desaProfile');
const { invalidateDesaPermissions } = require('../middlewares/desaPermission');
const ActivityLogger = require('../utils/activityLogger');
const duaLangkah = require('../services/duaLangkah.service');

const DEFAULT_PASSWORD = 'password';

const convertBigInt = (value) => {
  if (value === null || value === undefined) return value;
  return typeof value === 'bigint' ? value.toString() : value;
};

const isUsingDefaultPassword = async (passwordHash) => {
  try {
    return await bcrypt.compare(DEFAULT_PASSWORD, passwordHash);
  } catch {
    return false;
  }
};

/** Hak akses fitur halaman desa; hanya berlaku untuk akun operasional (role `desa`). */
const loadDesaPermissions = async (userId, role) => {
  if (String(role || '').trim().toLowerCase() !== 'desa') return [];
  try {
    const rows = await prisma.desa_user_permissions.findMany({
      where: { user_id: BigInt(String(userId)) },
      select: { permission_key: true }
    });
    return rows.map((row) => row.permission_key);
  } catch {
    return [];
  }
};

const buildAuthUserResponse = async (user, finalBidangId, bidangName) => {
  const responseData = {
    id: convertBigInt(user.id),
    name: user.name,
    email: user.email,
    role: user.role,
    avatar: user.avatar || null,
    desa_id: convertBigInt(user.desa_id),
    kecamatan_id: convertBigInt(user.kecamatan_id),
    bidang_id: finalBidangId,
    bidang_name: bidangName,
    dinas_id: convertBigInt(user.dinas_id),
    pegawai_id: convertBigInt(user.pegawai_id),
    nip: user.pegawai?.nip || null,
    jabatan: user.pegawai?.jabatan || null,
    tanggal_lahir: user.pegawai?.tanggal_lahir || null,
    status_kepegawaian: user.pegawai?.status_kepegawaian?.replace(/_/g, ' ') || null,
    pangkat: user.pegawai?.pangkat || null,
    golongan: user.pegawai?.golongan || null,
    sub_bidang: user.pegawai?.sub_bidang || null,
    is_active: user.is_active,
    must_change_password: await isUsingDefaultPassword(user.password),
    // Hak akses fitur halaman desa; hanya terisi untuk akun operasional (role `desa`).
    desa_permissions: await loadDesaPermissions(user.id, user.role),
    jabatan_desa: user.jabatan_desa || null,
    no_hp: user.no_hp || null,
    must_complete_profile: mustCompleteDesaProfile(user)
  };

  if (user.desa_id) {
    const desa = await prisma.desas.findUnique({
      where: { id: user.desa_id },
      select: {
        id: true,
        nama: true,
        kode: true,
        kecamatan_id: true,
        status_pemerintahan: true
      }
    });

    if (desa) {
      responseData.desa = {
        id: convertBigInt(desa.id),
        nama: desa.nama,
        kode: desa.kode,
        kecamatan_id: convertBigInt(desa.kecamatan_id),
        status_pemerintahan: desa.status_pemerintahan
      };

      const kecamatan = await prisma.kecamatans.findUnique({
        where: { id: desa.kecamatan_id },
        select: { id: true, nama: true, kode: true }
      });

      if (kecamatan) {
        responseData.desa.kecamatan = {
          id: convertBigInt(kecamatan.id),
          nama: kecamatan.nama,
          kode: kecamatan.kode
        };
      }
    }
  }

  if (user.kecamatan_id && !responseData.desa) {
    const kecamatan = await prisma.kecamatans.findUnique({
      where: { id: user.kecamatan_id },
      select: { id: true, nama: true, kode: true }
    });

    if (kecamatan) {
      responseData.kecamatan_name = kecamatan.nama;
      responseData.kecamatan = {
        id: convertBigInt(kecamatan.id),
        nama: kecamatan.nama,
        kode: kecamatan.kode
      };
    }
  }

  return responseData;
};

class UserController {
  /**
   * Get all users with filtering and pagination
   */
  async getAllUsers(req, res) {
    try {
      const { 
        role, 
        kecamatan_id, 
        desa_id, 
        bidang_id,
        search,
        page = 1, 
        limit = 50 
      } = req.query;

      const skip = (parseInt(page) - 1) * parseInt(limit);

      // Build filter conditions
      const where = {};
      
      if (role) {
        where.role = role;
      }
      
      if (kecamatan_id) {
        where.kecamatan_id = parseInt(kecamatan_id);
      }
      
      if (desa_id) {
        where.desa_id = parseInt(desa_id);
      }
      
      if (bidang_id) {
        where.bidang_id = parseInt(bidang_id);
      }
      
      if (search) {
        where.OR = [
          { name: { contains: search } },
          { email: { contains: search } }
        ];
      }

      // Get users with Prisma relations
      const [users, total] = await Promise.all([
        prisma.users.findMany({
          where,
          skip,
          take: parseInt(limit),
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            avatar: true,
            bidang_id: true,
            kecamatan_id: true,
            desa_id: true,
            jabatan_desa: true,
            no_hp: true,
            dinas_id: true,
            is_active: true,
            created_at: true,
            updated_at: true,
            pegawai_id: true,
            device_id: true,
            plain_password: true, // Include plain_password for admin view
            // Hak akses fitur akun desa: dasar kategori & filter di tab Akun Desa.
            desa_user_permissions: { select: { permission_key: true } },
            // Include pegawai relation (which includes bidangs)
            pegawai: {
              select: {
                id_pegawai: true,
                nama_pegawai: true,
                id_bidang: true,
                sub_bidang: true,
                nip: true,
                jabatan: true,
                eselon: true,
                unit_kerja: true,
                tmt_jabatan: true,
                pangkat: true,
                golongan: true,
                tempat_lahir: true,
                tanggal_lahir: true,
                status_kepegawaian: true,
                bidangs: {
                  select: {
                    id: true,
                    nama: true
                  }
                }
              }
            }
          },
          // Tie-breaker `id` wajib: puluhan akun lama warisan migrasi punya
          // created_at NULL, dan tanpa kunci kedua urutannya tidak pasti antar
          // permintaan — saat halaman mengambil data per halaman, baris bisa
          // terlewat atau muncul dua kali.
          orderBy: [
            { created_at: 'desc' },
            { id: 'desc' }
          ]
        }),
        prisma.users.count({ where })
      ]);

      // Fetch kecamatan, desa, and bidang (fallback) manually
      const usersWithRelations = await Promise.all(users.map(async (user) => {
        const userData = { ...user };
        
        // Get bidang from pegawai relation OR fallback to deprecated bidang_id
        if (user.pegawai?.bidangs) {
          // New system: bidang from pegawai table
          userData.bidang = user.pegawai.bidangs;
        } else if (user.bidang_id) {
          // Fallback: bidang from deprecated users.bidang_id column
          const bidang = await prisma.bidangs.findUnique({
            where: { id: BigInt(user.bidang_id) },
            select: { id: true, nama: true }
          });
          userData.bidang = bidang;
        } else {
          userData.bidang = null;
        }
        
        // Get kecamatan if kecamatan_id exists
        if (user.kecamatan_id) {
          const kecamatan = await prisma.kecamatans.findUnique({
            where: { id: user.kecamatan_id },
            select: { id: true, nama: true }
          });
          userData.kecamatan = kecamatan;
        }
        
        // Get desa if desa_id exists. Kecamatan induk ikut disertakan supaya
        // daftar akun desa bisa difilter per kecamatan di sisi frontend.
        if (user.desa_id) {
          const desa = await prisma.desas.findUnique({
            where: { id: user.desa_id },
            select: {
              id: true,
              nama: true,
              kecamatan_id: true,
              kecamatans: { select: { id: true, nama: true } }
            }
          });
          userData.desa = desa
            ? {
                id: desa.id,
                nama: desa.nama,
                kecamatan_id: desa.kecamatan_id,
                kecamatan: desa.kecamatans || null
              }
            : null;
        }
        
        // Get dinas if dinas_id exists
        if (user.dinas_id) {
          const dinas = await prisma.master_dinas.findUnique({
            where: { id: user.dinas_id },
            select: { id: true, kode_dinas: true, nama_dinas: true, singkatan: true }
          });
          userData.dinas = dinas;
        }
        
        return userData;
      }));

      // Transform data untuk response
      const transformedUsers = usersWithRelations.map(user => ({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        avatar: user.avatar || null,
        bidang_id: user.bidang_id,
        kecamatan_id: user.kecamatan_id,
        desa_id: user.desa_id,
        // Identitas kontak akun desa — ditampilkan di kartu user superadmin.
        jabatan_desa: user.jabatan_desa || null,
        no_hp: user.no_hp || null,
        profile_incomplete: mustCompleteDesaProfile(user),
        desa_permissions: (user.desa_user_permissions || []).map((p) => p.permission_key),
        dinas_id: user.dinas_id,
        pegawai_id: user.pegawai_id,
        nip: user.pegawai?.nip || null,
        jabatan: user.pegawai?.jabatan || null,
        eselon: user.pegawai?.eselon || null,
        unit_kerja: user.pegawai?.unit_kerja || null,
        tmt_jabatan: user.pegawai?.tmt_jabatan || null,
        pangkat: user.pegawai?.pangkat || null,
        golongan: user.pegawai?.golongan || null,
        tempat_lahir: user.pegawai?.tempat_lahir || null,
        tanggal_lahir: user.pegawai?.tanggal_lahir || null,
        status_kepegawaian: user.pegawai?.status_kepegawaian || null,
        sub_bidang: user.pegawai?.sub_bidang || null,
        device_id: user.device_id || null,
        // Bidang from pegawai relation OR fallback to deprecated bidang_id
        bidang: user.bidang || null,
        kecamatan: user.kecamatan || null,
        desa: user.desa || null,
        dinas: user.dinas || null,
        is_active: user.is_active,
        plain_password: user.role === 'superadmin' ? null : (user.plain_password || null),
        created_at: user.created_at,
        updated_at: user.updated_at
      }));

      res.json({
        success: true,
        message: 'Users retrieved successfully',
        data: transformedUsers,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total,
          totalPages: Math.ceil(total / parseInt(limit))
        }
      });
    } catch (error) {
      console.error('Error fetching users:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch users',
        error: error.message
      });
    }
  }

  /**
   * Get user by ID
   */
  async getUserById(req, res) {
    try {
      const { id } = req.params;

      const user = await prisma.users.findUnique({
        where: { id: BigInt(String(id)) },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          bidang_id: true,
          kecamatan_id: true,
          desa_id: true,
          dinas_id: true,
          pegawai_id: true,
          created_at: true,
          updated_at: true,
          // Include pegawai relation
          pegawai: {
            select: {
              id_pegawai: true,
              nama_pegawai: true,
              id_bidang: true,
              sub_bidang: true,
              nip: true,
              jabatan: true,
              eselon: true,
              unit_kerja: true,
              tmt_jabatan: true,
              pangkat: true,
              golongan: true,
              tempat_lahir: true,
              tanggal_lahir: true,
              status_kepegawaian: true,
              bidangs: {
                select: {
                  id: true,
                  nama: true
                }
              }
            }
          }
        }
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'User not found'
        });
      }

      // Fetch kecamatan, desa, and bidang (fallback) manually
      const userData = { ...user };
      
      // Get bidang from pegawai relation OR fallback to deprecated bidang_id
      if (user.pegawai?.bidangs) {
        // New system: bidang from pegawai table
        userData.bidang = user.pegawai.bidangs;
      } else if (user.bidang_id) {
        // Fallback: bidang from deprecated users.bidang_id column
        const bidang = await prisma.bidangs.findUnique({
          where: { id: BigInt(user.bidang_id) },
          select: { id: true, nama: true }
        });
        userData.bidang = bidang;
      } else {
        userData.bidang = null;
      }
      
      if (user.kecamatan_id) {
        const kecamatan = await prisma.kecamatans.findUnique({
          where: { id: user.kecamatan_id },
          select: { id: true, nama: true }
        });
        userData.kecamatan = kecamatan;
      }
      
      if (user.desa_id) {
        const desa = await prisma.desas.findUnique({
          where: { id: user.desa_id },
          select: { id: true, nama: true }
        });
        userData.desa = desa;
      }

      // Remove password from response
      const { password, ...userWithoutPassword } = userData;

      res.json({
        success: true,
        message: 'User retrieved successfully',
        data: userWithoutPassword
      });
    } catch (error) {
      console.error('Error fetching user:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch user',
        error: error.message
      });
    }
  }

  /**
   * Superadmin impersonates another user and receives a scoped JWT for that user.
   */
  async impersonateUser(req, res) {
    try {
      if (req.user?.role !== 'superadmin') {
        return res.status(403).json({
          success: false,
          message: 'Hanya superadmin yang dapat masuk sebagai user lain'
        });
      }

      const { id } = req.params;
      let targetId;
      try {
        targetId = BigInt(String(id));
      } catch {
        return res.status(400).json({
          success: false,
          message: 'ID user tidak valid'
        });
      }

      if (BigInt(String(req.user.id)) === targetId) {
        return res.status(400).json({
          success: false,
          message: 'Anda sudah berada di akun superadmin ini'
        });
      }

      const targetUser = await prisma.users.findUnique({
        where: { id: targetId },
        select: {
          id: true,
          name: true,
          email: true,
          password: true,
          role: true,
          avatar: true,
          desa_id: true,
          jabatan_desa: true,
          no_hp: true,
          kecamatan_id: true,
          bidang_id: true,
          dinas_id: true,
          pegawai_id: true,
          is_active: true,
          pegawai: {
            select: {
              id_pegawai: true,
              id_bidang: true,
              sub_bidang: true,
              nip: true,
              jabatan: true,
              tanggal_lahir: true,
              status_kepegawaian: true,
              pangkat: true,
              golongan: true,
              bidangs: {
                select: {
                  id: true,
                  nama: true
                }
              }
            }
          }
        }
      });

      if (!targetUser) {
        return res.status(404).json({
          success: false,
          message: 'User tidak ditemukan'
        });
      }

      if (targetUser.is_active === false) {
        return res.status(400).json({
          success: false,
          message: 'User tidak aktif, tidak dapat masuk sebagai akun ini'
        });
      }

      let finalBidangId = targetUser.bidang_id;
      let bidangName = null;

      if (targetUser.pegawai?.bidangs) {
        finalBidangId = Number(targetUser.pegawai.id_bidang);
        bidangName = targetUser.pegawai.bidangs.nama;

        if (targetUser.bidang_id !== finalBidangId) {
          await prisma.users.update({
            where: { id: targetUser.id },
            data: { bidang_id: finalBidangId }
          });
        }
      }

      const userForToken = {
        ...targetUser,
        bidang_id: finalBidangId,
        // Superadmin pemanggil sudah lolos 2FA (middleware auth mewajibkannya untuk superadmin).
        mfa: true
      };
      const token = generateToken(userForToken);
      const userResponse = await buildAuthUserResponse(targetUser, finalBidangId, bidangName);

      console.info(`[Impersonate] Superadmin ${req.user.email} (${req.user.id}) masuk sebagai ${targetUser.email} (${targetUser.id})`);

      res.json({
        success: true,
        message: `Berhasil masuk sebagai ${targetUser.name}`,
        data: {
          token,
          user: userResponse,
          impersonated_by: {
            id: req.user.id,
            name: req.user.name,
            email: req.user.email
          }
        }
      });
    } catch (error) {
      console.error('Error impersonating user:', error);
      res.status(500).json({
        success: false,
        message: 'Gagal masuk sebagai user',
        error: error.message
      });
    }
  }

  /**
   * Create new user
   */
  async createUser(req, res) {
    try {
      const { 
        name, 
        email, 
        password, 
        role, 
        bidang_id, 
        kecamatan_id, 
        desa_id,
        dinas_id,
        pegawai_id,
        is_active
      } = req.body;

      // Validate required fields
      if (!name || !email || !password || !role) {
        return res.status(400).json({
          success: false,
          message: 'Name, email, password, and role are required'
        });
      }

      // Check if email already exists
      const existingUser = await prisma.users.findFirst({
        where: { email }
      });

      if (existingUser) {
        return res.status(400).json({
          success: false,
          message: 'Email already exists'
        });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Create user
      const newUser = await prisma.users.create({
        data: {
          name,
          email,
          password: hashedPassword,
          plain_password: role === 'superadmin' ? null : password, // Never store plain password for superadmin
          role,
          is_active: is_active !== undefined ? is_active : true,
          bidang_id: bidang_id ? parseInt(bidang_id) : null,
          kecamatan_id: kecamatan_id ? parseInt(kecamatan_id) : null,
          desa_id: desa_id ? BigInt(desa_id) : null,
          dinas_id: dinas_id ? parseInt(dinas_id) : null,
          pegawai_id: pegawai_id ? BigInt(pegawai_id) : null
        },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          is_active: true,
          bidang_id: true,
          kecamatan_id: true,
          desa_id: true,
          dinas_id: true,
          pegawai_id: true,
          created_at: true,
          updated_at: true
        }
      });

      // Return user without password
      const userWithoutPassword = newUser;

      res.status(201).json({
        success: true,
        message: 'User created successfully',
        data: userWithoutPassword
      });
    } catch (error) {
      console.error('Error creating user:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to create user',
        error: error.message
      });
    }
  }

  /**
   * Update user
   */
  async updateUser(req, res) {
    try {
      const { id } = req.params;
      const { 
        name, 
        email, 
        password, 
        role, 
        bidang_id,  // This will update pegawai.id_bidang, not users.bidang_id
        sub_bidang,
        kecamatan_id, 
        desa_id,
        dinas_id,
        pegawai_id,
        is_active,
        tanggal_lahir,
        tempat_lahir,
        jabatan,
        nip,
        status_kepegawaian,
        eselon,
        unit_kerja,
        tmt_jabatan
      } = req.body;

      // Convert id to BigInt for proper comparison
      const userId = BigInt(id);

      // Check if user exists
      const existingUser = await prisma.users.findUnique({
        where: { id: userId },
        include: { pegawai: true }
      });

      if (!existingUser) {
        return res.status(404).json({
          success: false,
          message: 'User not found'
        });
      }

      // Check if email already taken by another user
      if (email) {
        const duplicateUser = await prisma.users.findFirst({
          where: {
            AND: [
              { id: { not: userId } },
              { email }
            ]
          }
        });

        if (duplicateUser) {
          return res.status(400).json({
            success: false,
            message: 'Email already exists'
          });
        }
      }

      // Build update data for users table
      const updateData = {};
      if (name !== undefined) updateData.name = name;
      if (email !== undefined) updateData.email = email;
      if (role !== undefined) {
        updateData.role = role;
        // Token lama user ini masih membawa role sebelumnya; buang cache supaya
        // request berikutnya langsung ditolak dan dia dipaksa login ulang.
        invalidateRoleCache(userId);
      }
      if (is_active !== undefined) {
        updateData.is_active = is_active;
        // Supaya sesi akun yang dinonaktifkan langsung diputus middleware auth.
        invalidateRoleCache(userId);
      }
      if (kecamatan_id !== undefined) updateData.kecamatan_id = kecamatan_id ? parseInt(kecamatan_id) : null;
      
      // Safe BigInt conversion
      if (desa_id !== undefined) {
        updateData.desa_id = desa_id ? BigInt(String(desa_id)) : null;
      }
      if (dinas_id !== undefined) updateData.dinas_id = dinas_id ? parseInt(dinas_id) : null;
      if (pegawai_id !== undefined) {
        updateData.pegawai_id = pegawai_id ? BigInt(String(pegawai_id)) : null;
      }

      // Hash password if provided
      if (password) {
        updateData.password = await bcrypt.hash(password, 10);
      }

      // Update tanggal_lahir, jabatan, nip on pegawai table
      const hasPegawaiFields = [tanggal_lahir, tempat_lahir, jabatan, nip, status_kepegawaian, eselon, unit_kerja, tmt_jabatan, sub_bidang].some(v => v !== undefined);
      
      if (existingUser.pegawai_id) {
        const pegawaiUpdate = {};
        if (tanggal_lahir !== undefined) pegawaiUpdate.tanggal_lahir = tanggal_lahir ? new Date(tanggal_lahir) : null;
        if (tempat_lahir !== undefined) pegawaiUpdate.tempat_lahir = tempat_lahir || null;
        if (jabatan !== undefined) pegawaiUpdate.jabatan = jabatan || null;
        if (nip !== undefined) pegawaiUpdate.nip = nip || null;
        if (status_kepegawaian !== undefined) pegawaiUpdate.status_kepegawaian = status_kepegawaian || null;
        if (eselon !== undefined) pegawaiUpdate.eselon = eselon || null;
        if (unit_kerja !== undefined) pegawaiUpdate.unit_kerja = unit_kerja || null;
        if (tmt_jabatan !== undefined) pegawaiUpdate.tmt_jabatan = tmt_jabatan ? new Date(tmt_jabatan) : null;
        if (sub_bidang !== undefined) pegawaiUpdate.sub_bidang = sub_bidang || null;
        
        if (Object.keys(pegawaiUpdate).length > 0) {
          await prisma.pegawai.update({
            where: { id_pegawai: existingUser.pegawai_id },
            data: pegawaiUpdate
          });
        }
      } else if (hasPegawaiFields) {
        // Auto-create pegawai record for DPMD staff without one
        // Cek bidang: dari user yang ada, dari request body, atau tolak
        const resolvedBidangId = existingUser.bidang_id || (bidang_id ? parseInt(bidang_id) : null);
        if (!resolvedBidangId) {
          return res.status(400).json({ success: false, message: 'User belum memiliki bidang. Silakan set bidang terlebih dahulu sebelum mengisi data pegawai.' });
        }
        const bidangExists = await prisma.bidangs.findUnique({ where: { id: BigInt(String(resolvedBidangId)) } });
        if (!bidangExists) {
          return res.status(400).json({ success: false, message: `Bidang dengan ID ${resolvedBidangId} tidak ditemukan di database.` });
        }
        const newPegawai = await prisma.pegawai.create({
          data: {
            nama_pegawai: existingUser.name,
            id_bidang: BigInt(String(resolvedBidangId)),
            sub_bidang: sub_bidang || null,
            tanggal_lahir: tanggal_lahir ? new Date(tanggal_lahir) : null,
            tempat_lahir: tempat_lahir || null,
            jabatan: jabatan || null,
            nip: nip || null,
            status_kepegawaian: status_kepegawaian || null,
            eselon: eselon || null,
            unit_kerja: unit_kerja || null,
            tmt_jabatan: tmt_jabatan ? new Date(tmt_jabatan) : null,
            created_at: new Date(),
            updated_at: new Date(),
          }
        });
        // Link pegawai to user
        updateData.pegawai_id = newPegawai.id_pegawai;
        // Sinkronkan bidang_id di users table juga
        if (!existingUser.bidang_id) {
          updateData.bidang_id = parseInt(resolvedBidangId);
        }
      }

      // Update bidang: support both systems (pegawai table & deprecated users.bidang_id)
      if (bidang_id !== undefined) {
        if (existingUser.pegawai_id) {
          // New system: update pegawai.id_bidang
          await prisma.pegawai.update({
            where: { id_pegawai: existingUser.pegawai_id },
            data: { id_bidang: bidang_id ? BigInt(String(bidang_id)) : null }
          });
        } else {
          // Fallback: update deprecated users.bidang_id
          updateData.bidang_id = bidang_id ? parseInt(bidang_id) : null;
        }
      }

      // Update user
      const updatedUser = await prisma.users.update({
        where: { id: userId },
        data: updateData,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          is_active: true,
          bidang_id: true,  // This column exists but might be deprecated
          kecamatan_id: true,
          desa_id: true,
          dinas_id: true,
          pegawai_id: true,
          created_at: true,
          updated_at: true,
          pegawai: {
            select: {
              id_pegawai: true,
              id_bidang: true,
              sub_bidang: true,
              nip: true,
              jabatan: true,
              eselon: true,
              unit_kerja: true,
              tmt_jabatan: true,
              pangkat: true,
              golongan: true,
              tempat_lahir: true,
              tanggal_lahir: true,
              status_kepegawaian: true,
              bidangs: {
                select: {
                  id: true,
                  nama: true
                }
              }
            }
          }
        }
      });

      // Add bidang from pegawai relation OR fallback to deprecated bidang_id
      let bidang = null;
      if (updatedUser.pegawai?.bidangs) {
        // New system: bidang from pegawai table
        bidang = updatedUser.pegawai.bidangs;
      } else if (updatedUser.bidang_id) {
        // Fallback: bidang from deprecated users.bidang_id column
        const bidangData = await prisma.bidangs.findUnique({
          where: { id: BigInt(updatedUser.bidang_id) },
          select: { id: true, nama: true }
        });
        bidang = bidangData;
      }

      const userResponse = {
        ...updatedUser,
        bidang: bidang
      };

      res.json({
        success: true,
        message: 'User updated successfully',
        data: userResponse
      });
    } catch (error) {
      console.error('Error updating user:', error);
      console.error('Error details:', {
        message: error.message,
        stack: error.stack,
        code: error.code
      });
      res.status(500).json({
        success: false,
        message: 'Failed to update user',
        error: error.message,
        details: process.env.NODE_ENV === 'development' ? error.stack : undefined
      });
    }
  }

  /**
   * Nonaktifkan user (route DELETE dipertahankan).
   *
   * Sengaja tidak menghapus baris users: 28 tabel (log aktivitas, log
   * kelembagaan, proposal/LPJ bankeu, riwayat login, chat, dst.) ber-FK
   * ON DELETE CASCADE ke users, jadi hapus akun = hapus seluruh jejak kerjanya.
   * Akun nonaktif ditolak saat login dan sesinya diputus di middleware auth.
   */
  async deleteUser(req, res) {
    try {
      const bigId = BigInt(String(req.params.id));

      const existingUser = await prisma.users.findUnique({
        where: { id: bigId },
        select: { id: true, name: true, email: true, role: true, is_active: true }
      });

      if (!existingUser) {
        return res.status(404).json({
          success: false,
          message: 'User not found'
        });
      }

      if (String(req.user.id) === String(bigId)) {
        return res.status(400).json({
          success: false,
          message: 'Tidak bisa menonaktifkan akun Anda sendiri'
        });
      }

      if (existingUser.role === 'superadmin') {
        const superadminAktif = await prisma.users.count({
          where: { role: 'superadmin', is_active: true }
        });

        if (superadminAktif <= 1) {
          return res.status(400).json({
            success: false,
            message: 'Tidak bisa menonaktifkan superadmin aktif terakhir'
          });
        }
      }

      await prisma.users.update({
        where: { id: bigId },
        data: { is_active: false, updated_at: new Date() }
      });
      invalidateRoleCache(bigId);
      invalidateDesaPermissions(bigId);

      ActivityLogger.log({
        userId: BigInt(String(req.user.id)),
        userName: req.user.name,
        userRole: req.user.role,
        module: 'manajemen_user',
        action: 'update',
        entityType: 'users',
        entityId: bigId,
        entityName: existingUser.name,
        description: `${req.user.name} menonaktifkan akun "${existingUser.name}" (${existingUser.email})`,
        oldValue: { is_active: existingUser.is_active },
        newValue: { is_active: false },
        ipAddress: ActivityLogger.getIpFromRequest(req),
        userAgent: ActivityLogger.getUserAgentFromRequest(req),
      }).catch(() => {});

      res.json({
        success: true,
        message: 'Akun berhasil dinonaktifkan'
      });
    } catch (error) {
      console.error('Error deactivating user:', error);
      res.status(500).json({
        success: false,
        message: 'Gagal menonaktifkan akun',
        error: error.message
      });
    }
  }

  /**
   * Reset user password
   */
  async resetPassword(req, res) {
    try {
      const { id } = req.params;
      const { password } = req.body;

      // Validate password
      if (!password) {
        return res.status(400).json({
          success: false,
          message: 'Password is required'
        });
      }

      // Check if user exists
      const existingUser = await prisma.users.findUnique({
        where: { id: BigInt(String(id)) }
      });

      if (!existingUser) {
        return res.status(404).json({
          success: false,
          message: 'User not found'
        });
      }

      // Hash new password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Update password - never store plain password for superadmin
      await prisma.users.update({
        where: { id: BigInt(String(id)) },
        data: { 
          password: hashedPassword,
          plain_password: existingUser.role === 'superadmin' ? null : password
        }
      });

      res.json({
        success: true,
        message: 'Password reset successfully'
      });
    } catch (error) {
      console.error('Error resetting password:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to reset password',
        error: error.message
      });
    }
  }

  /**
   * Superadmin mereset 2FA satu akun (HP hilang/ganti); pegawai memasang ulang saat login berikutnya.
   */
  async reset2fa(req, res) {
    try {
      if (!/^\d+$/.test(String(req.params.id))) {
        return res.status(400).json({ success: false, message: 'ID user tidak valid' });
      }
      const ada = await duaLangkah.reset(req.params.id);
      console.info(`[2FA] Superadmin ${req.user.email} (${req.user.id}) mereset 2FA user ${req.params.id}`);
      res.json({
        success: true,
        message: ada
          ? '2FA direset. Pemilik akun akan memindai QR baru saat login berikutnya.'
          : 'Akun ini belum memasang 2FA.'
      });
    } catch (error) {
      console.error('Error resetting 2FA:', error);
      res.status(500).json({ success: false, message: 'Gagal mereset 2FA', error: error.message });
    }
  }

  /**
   * Lihat hak akses fitur milik satu akun operasional desa.
   * Untuk staf DPMD supaya bisa membantu desa tanpa harus impersonate Admin Desa.
   */
  async getDesaPermissions(req, res) {
    try {
      const user = await prisma.users.findUnique({
        where: { id: BigInt(String(req.params.id)) },
        select: { id: true, name: true, email: true, role: true, desa_id: true }
      });

      if (!user) {
        return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
      }

      if (user.role !== 'desa') {
        return res.status(400).json({
          success: false,
          message: 'Hak akses fitur hanya berlaku untuk akun operasional desa'
        });
      }

      res.json({
        success: true,
        data: {
          user: {
            id: convertBigInt(user.id),
            name: user.name,
            email: user.email,
            desa_id: convertBigInt(user.desa_id)
          },
          catalog: DESA_PERMISSIONS,
          permissions: await loadDesaPermissions(user.id, user.role)
        }
      });
    } catch (error) {
      console.error('Error fetching desa permissions:', error);
      res.status(500).json({ success: false, message: 'Gagal memuat hak akses', error: error.message });
    }
  }

  /**
   * Ubah hak akses fitur satu akun operasional desa (dari sisi staf DPMD).
   */
  async updateDesaPermissions(req, res) {
    try {
      const user = await prisma.users.findUnique({
        where: { id: BigInt(String(req.params.id)) },
        select: { id: true, name: true, email: true, role: true }
      });

      if (!user) {
        return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
      }

      if (user.role !== 'desa') {
        return res.status(400).json({
          success: false,
          message: 'Hak akses fitur hanya berlaku untuk akun operasional desa'
        });
      }

      const before = await loadDesaPermissions(user.id, user.role);
      const permissions = sanitizePermissionKeys(req.body.permissions);
      const actorId = BigInt(String(req.user.id));

      await prisma.$transaction(async (tx) => {
        await tx.desa_user_permissions.deleteMany({ where: { user_id: user.id } });
        if (permissions.length > 0) {
          await tx.desa_user_permissions.createMany({
            data: permissions.map((key) => ({
              user_id: user.id,
              permission_key: key,
              created_by: actorId
            }))
          });
        }
      });

      invalidateDesaPermissions(user.id);

      ActivityLogger.log({
        userId: actorId,
        userName: req.user.name,
        userRole: req.user.role,
        module: 'manajemen_akun_desa',
        action: 'update',
        entityType: 'users',
        entityId: user.id,
        entityName: user.name,
        description: `${req.user.name} (DPMD) mengubah hak akses "${user.name}" (${user.email}) dari [${before.join(', ') || 'kosong'}] menjadi [${permissions.join(', ') || 'kosong'}]`,
        oldValue: { permissions: before },
        newValue: { permissions },
        ipAddress: ActivityLogger.getIpFromRequest(req),
        userAgent: ActivityLogger.getUserAgentFromRequest(req)
      }).catch(() => {});

      res.json({ success: true, message: 'Hak akses berhasil diperbarui', data: { permissions } });
    } catch (error) {
      console.error('Error updating desa permissions:', error);
      res.status(500).json({ success: false, message: 'Gagal memperbarui hak akses', error: error.message });
    }
  }

  /**
   * Get user statistics
   */
  async getUserStats(req, res) {
    try {
      // First, get all user counts
      const [
        total,
        superadminCount,
        kepalaDinasCount,
        sekretarisDinasCount,
        kepalaBidangCount,
        ketuaTimCount,
        pegawaiCount,
        kecamatanCount,
        allDesaRoleCount
      ] = await Promise.all([
        prisma.users.count(),
        prisma.users.count({ where: { role: 'superadmin' } }),
        prisma.users.count({ where: { role: 'kepala_dinas' } }),
        prisma.users.count({ where: { role: 'sekretaris_dinas' } }),
        prisma.users.count({ where: { role: 'kepala_bidang' } }),
        prisma.users.count({ where: { role: 'ketua_tim' } }),
        prisma.users.count({ where: { role: 'pegawai' } }),
        prisma.users.count({ where: { role: 'kecamatan' } }),
        prisma.users.count({ where: { role: 'desa' } })
      ]);

      // Get users with role 'desa' and join with desas table
      const usersWithDesa = await prisma.users.findMany({
        where: { role: 'desa' },
        select: {
          id: true,
          desa_id: true
        }
      });

      // Count desa and kelurahan by checking desas table
      let desaCount = 0;
      let kelurahanCount = 0;

      // satu query untuk semua desa, bukan satu query per akun (dashboard memanggil ini berkala)
      const idDesa = [...new Set(usersWithDesa.map((u) => u.desa_id).filter(Boolean))];
      const statusDesa = new Map(
        (await prisma.desas.findMany({
          where: { id: { in: idDesa } },
          select: { id: true, status_pemerintahan: true }
        })).map((d) => [String(d.id), d.status_pemerintahan])
      );

      for (const user of usersWithDesa) {
        const status = user.desa_id ? statusDesa.get(String(user.desa_id)) : null;
        if (status === 'desa') desaCount++;
        else if (status === 'kelurahan') kelurahanCount++;
      }

      // Calculate total pegawai DPMD (only 5 valid roles)
      const totalPegawaiDPMD = kepalaDinasCount + sekretarisDinasCount + kepalaBidangCount + 
                                ketuaTimCount + pegawaiCount;

      res.json({
        success: true,
        message: 'User statistics retrieved successfully',
        data: {
          total,
          superadmin: superadminCount,
          kepala_dinas: kepalaDinasCount,
          sekretaris_dinas: sekretarisDinasCount,
          kepala_bidang: kepalaBidangCount,
          ketua_tim: ketuaTimCount,
          pegawai: pegawaiCount,
          total_pegawai_dpmd: totalPegawaiDPMD, // Total pegawai internal (5 role)
          kecamatan: kecamatanCount,
          desa: desaCount, // Admin Desa (416)
          kelurahan: kelurahanCount // Admin Kelurahan (sisanya)
        }
      });
    } catch (error) {
      console.error('Error fetching user stats:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to fetch user statistics',
        error: error.message
      });
    }
  }

  /**
   * Change user password
   */
  async changePassword(req, res) {
    try {
      const userId = req.user.id; // From auth middleware
      const { currentPassword, newPassword } = req.body;

      // Validate input
      if (!currentPassword || !newPassword) {
        return res.status(400).json({
          success: false,
          message: 'Password saat ini dan password baru harus diisi'
        });
      }

      if (newPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Password baru minimal 6 karakter'
        });
      }

      // Get user from database
      const user = await prisma.users.findUnique({
        where: { id: BigInt(userId) }
      });

      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'User tidak ditemukan'
        });
      }

      // Verify current password
      const isPasswordValid = await bcrypt.compare(currentPassword, user.password);
      if (!isPasswordValid) {
        return res.status(401).json({
          success: false,
          message: 'Password saat ini salah'
        });
      }

      // Hash new password
      const hashedPassword = await bcrypt.hash(newPassword, 10);

      // Update password - never store plain password for superadmin
      await prisma.users.update({
        where: { id: BigInt(userId) },
        data: { 
          password: hashedPassword,
          plain_password: user.role === 'superadmin' ? null : newPassword
        }
      });

      res.json({
        success: true,
        message: 'Password berhasil diubah'
      });
    } catch (error) {
      console.error('Error changing password:', error);
      res.status(500).json({
        success: false,
        message: 'Gagal mengubah password',
        error: error.message
      });
    }
  }

  async uploadAvatar(req, res) {
    try {
      const { id } = req.params;
      const fs = require('fs');
      const path = require('path');

      console.log('[Avatar Upload] Starting upload for user ID:', id);
      console.log('[Avatar Upload] File:', req.file);

      if (!req.file) {
        console.log('[Avatar Upload] ❌ No file in request');
        return res.status(400).json({
          success: false,
          message: 'No file uploaded'
        });
      }

      // Check if storage directory exists
      const storageDir = path.join(__dirname, '../../storage/avatars/');
      if (!fs.existsSync(storageDir)) {
        console.error('[Avatar Upload] ❌ Storage directory does not exist:', storageDir);
        return res.status(500).json({
          success: false,
          message: 'Storage directory not configured properly',
          error: 'STORAGE_DIR_NOT_FOUND'
        });
      }

      // Check write permission
      try {
        const testFile = path.join(storageDir, '.write_test');
        fs.writeFileSync(testFile, 'test');
        fs.unlinkSync(testFile);
        console.log('[Avatar Upload] ✅ Storage directory writable');
      } catch (permError) {
        console.error('[Avatar Upload] ❌ Storage directory not writable:', permError);
        return res.status(500).json({
          success: false,
          message: 'Storage directory is not writable',
          error: 'STORAGE_NOT_WRITABLE'
        });
      }

      // Check if user exists
      console.log('[Avatar Upload] Checking if user exists...');
      const user = await prisma.users.findUnique({
        where: { id: BigInt(String(id)) }
      });

      if (!user) {
        console.log('[Avatar Upload] ❌ User not found:', id);
        // Delete uploaded file if user not found
        const uploadedFilePath = path.join(__dirname, '../../storage/avatars/', req.file.filename);
        if (fs.existsSync(uploadedFilePath)) {
          fs.unlinkSync(uploadedFilePath);
        }
        
        return res.status(404).json({
          success: false,
          message: 'User not found'
        });
      }

      console.log('[Avatar Upload] ✅ User found:', user.name);

      // Delete old avatar if exists
      if (user.avatar) {
        const oldAvatarPath = path.join(__dirname, '../../', user.avatar);
        if (fs.existsSync(oldAvatarPath)) {
          try {
            fs.unlinkSync(oldAvatarPath);
            console.log('[Avatar Upload] 🗑️  Old avatar deleted');
          } catch (err) {
            console.warn('[Avatar Upload] ⚠️  Could not delete old avatar:', err);
          }
        }
      }

      // Update user with new avatar path
      const avatarPath = `/storage/avatars/${req.file.filename}`;
      console.log('[Avatar Upload] Updating database with path:', avatarPath);
      
      const updatedUser = await prisma.users.update({
        where: { id: BigInt(String(id)) },
        data: { avatar: avatarPath },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          avatar: true,
          is_active: true,
          created_at: true
        }
      });

      console.log('[Avatar Upload] ✅ Avatar uploaded successfully:', req.file.filename);

      return res.status(200).json({
        success: true,
        message: 'Avatar uploaded successfully',
        data: {
          ...updatedUser,
          nama: updatedUser.name // Add nama alias for frontend compatibility
        }
      });
    } catch (error) {
      console.error('[Avatar Upload] ❌ Error uploading avatar:', error);
      console.error('[Avatar Upload] Error stack:', error.stack);
      
      // Delete uploaded file on error
      if (req.file) {
        const fs = require('fs');
        const path = require('path');
        const uploadedFilePath = path.join(__dirname, '../../storage/avatars/', req.file.filename);
        if (fs.existsSync(uploadedFilePath)) {
          try {
            fs.unlinkSync(uploadedFilePath);
            console.log('[Avatar Upload] 🗑️  Cleaned up uploaded file after error');
          } catch (err) {
            console.warn('[Avatar Upload] ⚠️  Could not delete uploaded file after error:', err);
          }
        }
      }
      
      return res.status(500).json({
        success: false,
        message: 'Failed to upload avatar',
        error: error.message,
        errorCode: error.code || 'UNKNOWN_ERROR'
      });
    }
  }
}

module.exports = new UserController();
