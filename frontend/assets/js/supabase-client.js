// ============================================================
// Supabase: Auth + Database (profiles + progress_items)
// بيستبدل نظام Firebase القديم (firebase-init.js)
// بيشتغل من الفرونت مباشرة بدون الحاجة للباك إند
// ============================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://ckdgtniilctkxuclujdr.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNrZGd0bmlpbGN0a3h1Y2x1amRyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5OTUwMjIsImV4cCI6MjExMTU3MTAyMn0.B-oIxWxGvZ4AdmCENVtfsqHBRyWjFHOEU0FrvbbljNI';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const ADMIN_EMAIL = 'riham1061989@gmail.com'; // نفس الـADMIN_EMAIL على Render

// ============================================================
// واجهة عامة بنفس شكل النظام القديم — ما محتاجش تغيّر منطق باقي الكود
// ============================================================

function authUser(u) {
  if (!u) return null;
  return { id: u.id, full_name: u.user_metadata?.full_name || u.email, email: u.email };
}

// بينشئ صف في profiles أول مرة (مكافئ setDoc في Firestore القديم)
// extra: { school_name, class_name, grade_year } — بتتبعت وقت التسجيل بس (مش محتاجين نعدلها هنا تاني)
async function ensureProfile(u, extra) {
  if (!u) return;
  const row = { id: u.id, full_name: u.user_metadata?.full_name || u.email };
  const meta = u.user_metadata || {};
  if (extra?.school_name ?? meta.school_name) row.school_name = extra?.school_name ?? meta.school_name;
  if (extra?.class_name ?? meta.class_name) row.class_name = extra?.class_name ?? meta.class_name;
  if (extra?.grade_year ?? meta.grade_year) row.grade_year = extra?.grade_year ?? meta.grade_year;
  try {
    await supabase.from('profiles').upsert(row, { onConflict: 'id', ignoreDuplicates: true });
  } catch { /* تجاهل — مش حرج لو فشلت */ }
}

// تسجيل حساب جديد — extra: { school_name, class_name, grade_year }
async function signup(fullName, email, password, extra = {}) {
  const { data, error } = await supabase.auth.signUp({
    email, password,
    options: { data: { full_name: fullName, ...extra } },
  });
  if (error) throw error;
  if (data.user) await ensureProfile(data.user, extra);
  // لو إعداد "Confirm email" شغال في Supabase، مفيش session هنا لحد ما المستخدم يأكد من إيميله
  return { ...authUser(data.user), needsEmailConfirmation: !data.session };
}

// تسجيل دخول بإيميل
async function login(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return authUser(data.user);
}

// تسجيل دخول بـGoogle — ملحوظة: Supabase بيشتغل بتحويل صفحة (redirect) مش popup زي Firebase
async function loginGoogle() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.href },
  });
  if (error) throw error;
  return null; // الصفحة هتتحول لجوجل وترجع؛ onAuthChange هيستلم النتيجة بعد الرجوع
}

// إضافة/تغيير باسورد للحساب الحالي — ده اللي بيخلي حساب اتعمل بجوجل يقدر كمان يدخل بإيميل وباسورد
// (الطريقة الرسمية من Supabase: https://supabase.com/docs/guides/auth/auth-identity-linking)
async function setPassword(newPassword) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw error;
  return true;
}

// تسجيل خروج
async function logout() {
  await supabase.auth.signOut();
}

// التوكن الحالي (لاستخدامه مع الباك إند، بدل Firebase getIdToken القديم)
async function getAccessToken() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || null;
}

// مراقبة حالة تسجيل الدخول (بينادي فورًا بالحالة الحالية كمان، زي onAuthStateChanged)
function onAuthChange(callback) {
  supabase.auth.onAuthStateChange((_event, session) => {
    const u = session?.user || null;
    if (u) ensureProfile(u);
    callback(authUser(u));
  });
}

// هل المستخدم أدمن؟
function isAdmin(user) {
  return !!user && user.email === ADMIN_EMAIL;
}

// جلب بيانات البروفايل الحالي (grade_year, school_name, class_name, full_name, role)
async function getProfile() {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return null;
  try {
    const { data, error } = await supabase.from('profiles')
      .select('full_name,grade_year,school_name,class_name,role,must_change_password').eq('id', uid).maybeSingle();
    if (error) return null;
    return data;
  } catch { return null; }
}

// الفصول اللي المدرّس الحالي مسؤول عنها (classes.teacher_id = المستخدم الحالي)
async function getMyClasses() {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return [];
  try {
    const { data, error } = await supabase.from('classes')
      .select('grade_year,class_name').eq('teacher_id', uid);
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// طلاب فصل معيّن (بعد ما RLS تتأكد إن المستخدم الحالي فعلاً مدرّس الفصل ده)
async function getStudentsOfClass(gradeYear, className) {
  try {
    const { data, error } = await supabase.from('profiles')
      .select('id,full_name,grade_year,class_name')
      .eq('grade_year', gradeYear).eq('class_name', className);
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// بيانات طالب واحد بتفاصيلها (الاسم + تقدّمه الكامل بما فيه سجل كل درس ودرجته)
async function getStudentDetail(userId) {
  try {
    const { data: profile, error: perr } = await supabase.from('profiles')
      .select('id,full_name,grade_year,class_name,school_name').eq('id', userId).maybeSingle();
    if (perr || !profile) return null;
    const { data: row, error: rerr } = await supabase.from('progress_items')
      .select('value').eq('user_id', userId).eq('key', 'ps_progress_v1').maybeSingle();
    let progress = null;
    if (!rerr && row) { try { progress = JSON.parse(row.value); } catch { progress = null; } }
    return { profile, progress };
  } catch { return null; }
}

// تقدّم (XP وغيره) لمجموعة طلاب دفعة واحدة — بيرجع Map من user_id لكائن XP
async function getProgressFor(userIds) {
  if (!userIds.length) return {};
  try {
    const { data, error } = await supabase.from('progress_items')
      .select('user_id,value').eq('key', 'ps_progress_v1').in('user_id', userIds);
    if (error) return {};
    const out = {};
    (data || []).forEach((r) => {
      try { out[r.user_id] = JSON.parse(r.value); } catch { out[r.user_id] = null; }
    });
    return out;
  } catch { return {}; }
}

// تحديث بيانات البروفايل (fields: أي من grade_year/school_name/class_name/full_name)
async function updateProfile(fields) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return false;
  try {
    const { error } = await supabase.from('profiles').update(fields).eq('id', uid);
    return !error;
  } catch { return false; }
}

// حفظ التقدم في progress_items
async function saveProgress(items) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return false;
  const rows = Object.keys(items).map((key) => ({
    user_id: uid, key, value: items[key].value, mtime: items[key].mtime,
  }));
  if (!rows.length) return true;
  try {
    const { error } = await supabase.from('progress_items').upsert(rows, { onConflict: 'user_id,key' });
    return !error;
  } catch { return false; }
}

// جلب التقدم من progress_items
async function getProgress() {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return null;
  try {
    const { data, error } = await supabase.from('progress_items').select('key,value,mtime').eq('user_id', uid);
    if (error) return null;
    const items = {};
    (data || []).forEach((r) => { items[r.key] = { value: r.value, mtime: Number(r.mtime) }; });
    return items;
  } catch { return null; }
}

// ============================================================
// الدروس/الملخصات الإضافية (من المدرّس أو من المنصة)
// ============================================================

// إضافة درس/ملخص جديد — purpose: 'lesson'|'summary'|'review', lessonType: 'card'|'quiz'
// content: { cards:[{emoji,title,body}] } أو { questions:[{q,options:[],correct:0}] }
async function createCustomLesson(gradeYear, className, title, purpose, lessonType, content) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) throw new Error('لازم تسجّل دخول');
  const { error } = await supabase.from('custom_lessons').insert({
    created_by: uid, grade_year: gradeYear, class_name: className || null,
    title, purpose, lesson_type: lessonType, content,
  });
  if (error) throw error;
  return true;
}

// (للمدرّس/الأدمن) كل المحتوى اللي هو عمله
async function getMyCustomLessons() {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return [];
  try {
    const { data, error } = await supabase.from('custom_lessons')
      .select('id,title,grade_year,class_name,purpose,lesson_type,created_at')
      .eq('created_by', uid).order('created_at', { ascending: false });
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// مسح محتوى
async function deleteCustomLesson(id) {
  try {
    const { error } = await supabase.from('custom_lessons').delete().eq('id', id);
    return !error;
  } catch { return false; }
}

// (للطالب) كل المحتوى المتاح لصفه/فصله
async function getMyAvailableLessons() {
  try {
    const { data, error } = await supabase.from('custom_lessons')
      .select('id,title,purpose,lesson_type,created_at')
      .order('created_at', { ascending: false });
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// محتوى درس واحد بالتفصيل (للعرض)
async function getCustomLesson(id) {
  try {
    const { data, error } = await supabase.from('custom_lessons')
      .select('title,purpose,lesson_type,content').eq('id', id).maybeSingle();
    if (error) return null;
    return data;
  } catch { return null; }
}

// ============================================================
// الإعلانات
// ============================================================

// (للمدرّس) نشر إعلان لفصل من فصوله
async function createAnnouncement(gradeYear, className, title, body) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) throw new Error('لازم تسجّل دخول');
  const { error } = await supabase.from('announcements').insert({
    teacher_id: uid, grade_year: gradeYear, class_name: className, title, body: body || null,
  });
  if (error) throw error;
  return true;
}

// (للمدرّس) إعلانات فصل معيّن
async function getClassAnnouncements(gradeYear, className) {
  try {
    const { data, error } = await supabase.from('announcements')
      .select('id,title,body,created_at').eq('grade_year', gradeYear).eq('class_name', className)
      .order('created_at', { ascending: false });
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// (للمدرّس) مسح إعلان
async function deleteAnnouncement(id) {
  try {
    const { error } = await supabase.from('announcements').delete().eq('id', id);
    return !error;
  } catch { return false; }
}

// (للطالب) إعلانات فصله هو بس (RLS بتفلترها)
async function getMyAnnouncements() {
  try {
    const { data, error } = await supabase.from('announcements')
      .select('title,body,created_at').order('created_at', { ascending: false }).limit(5);
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// ============================================================
// التقييمات (درجات يدوية من المدرّس)
// ============================================================

// (للمدرّس) إضافة تقييم لطالب
async function addEvaluation(studentId, title, score, maxScore, note) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) throw new Error('لازم تسجّل دخول');
  const { error } = await supabase.from('evaluations').insert({
    teacher_id: uid, student_id: studentId, title, score, max_score: maxScore || 100, note: note || null,
  });
  if (error) throw error;
  return true;
}

// (للمدرّس) كل تقييمات طالب معيّن
async function getStudentEvaluations(studentId) {
  try {
    const { data, error } = await supabase.from('evaluations')
      .select('id,title,score,max_score,note,created_at').eq('student_id', studentId)
      .order('created_at', { ascending: false });
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// (للمدرّس) مسح تقييم
async function deleteEvaluation(evalId) {
  try {
    const { error } = await supabase.from('evaluations').delete().eq('id', evalId);
    return !error;
  } catch { return false; }
}

// (للطالب) تقييماته هو
async function getMyEvaluations() {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return [];
  try {
    const { data, error } = await supabase.from('evaluations')
      .select('title,score,max_score,note,created_at').eq('student_id', uid)
      .order('created_at', { ascending: false });
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// ============================================================
// الواجبات
// ============================================================

// (للمدرّس) عمل واجب جديد لفصل من فصوله
async function createAssignment(gradeYear, className, title, description, dueDate) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) throw new Error('لازم تسجّل دخول');
  const { error } = await supabase.from('assignments').insert({
    teacher_id: uid, grade_year: gradeYear, class_name: className,
    title, description: description || null, due_date: dueDate || null,
  });
  if (error) throw error;
  return true;
}

// (للمدرّس) واجبات فصل معيّن + عدد اللي سلّموا كل واجب
async function getClassAssignments(gradeYear, className) {
  try {
    const { data, error } = await supabase.from('assignments')
      .select('id,title,description,due_date,created_at')
      .eq('grade_year', gradeYear).eq('class_name', className)
      .order('created_at', { ascending: false });
    if (error) return [];
    const assignments = data || [];
    for (const a of assignments) {
      const { count } = await supabase.from('assignment_submissions')
        .select('id', { count: 'exact', head: true }).eq('assignment_id', a.id);
      a.submittedCount = count || 0;
    }
    return assignments;
  } catch { return []; }
}

// (للمدرّس) مين سلّم واجب معيّن
async function getAssignmentSubmissions(assignmentId) {
  try {
    const { data, error } = await supabase.from('assignment_submissions')
      .select('student_id,submitted_at').eq('assignment_id', assignmentId);
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// (للمدرّس) مسح واجب
async function deleteAssignment(assignmentId) {
  try {
    const { error } = await supabase.from('assignments').delete().eq('id', assignmentId);
    return !error;
  } catch { return false; }
}

// (للطالب) واجبات فصله هو بس (RLS بتفلترها تلقائي)، مع هل هو سلّمها ولا لأ
async function getMyAssignments() {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return [];
  try {
    const { data, error } = await supabase.from('assignments')
      .select('id,title,description,due_date,created_at').order('due_date', { ascending: true });
    if (error) return [];
    const assignments = data || [];
    const { data: subs } = await supabase.from('assignment_submissions')
      .select('assignment_id').eq('student_id', uid);
    const doneIds = new Set((subs || []).map((s) => s.assignment_id));
    assignments.forEach((a) => { a.done = doneIds.has(a.id); });
    return assignments;
  } catch { return []; }
}

// (للطالب) تسجيل إنه سلّم الواجب
async function submitAssignment(assignmentId) {
  const { data: { session } } = await supabase.auth.getSession();
  const uid = session?.user?.id;
  if (!uid) return false;
  try {
    const { error } = await supabase.from('assignment_submissions')
      .upsert({ assignment_id: assignmentId, student_id: uid }, { onConflict: 'assignment_id,student_id' });
    return !error;
  } catch { return false; }
}

// ============================================================
// نسيان الباسورد
// ============================================================
async function sendPasswordReset(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: location.origin + '/reset-password.html',
  });
  if (error) throw error;
  return true;
}

// ============================================================
// دوال الأدمن (RPC — كل واحدة بتتأكد بنفسها في السيرفر إن المستخدم أدمن فعلاً)
// ============================================================
async function adminSetTeacher(email, classes) {
  const { error } = await supabase.rpc('admin_set_teacher', { p_email: email, p_classes: classes });
  if (error) throw error;
  return true;
}
async function adminSetRole(email, role) {
  const { error } = await supabase.rpc('admin_set_role', { p_email: email, p_role: role });
  if (error) throw error;
  return true;
}
async function adminAddClass(school, grade, className) {
  const { error } = await supabase.rpc('admin_add_class', { p_school: school, p_grade: grade, p_class: className });
  if (error) throw error;
  return true;
}
async function adminListClasses() {
  try {
    const { data, error } = await supabase.rpc('admin_list_classes');
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// ============================================================
// طلبات انضمام المدرسين الخصوصيين (انترفيو أونلاين — مفيش حساب مطلوب للتقديم)
// ============================================================
const TEACHER_BUCKET = 'teacher-portfolios';

// بيرفع كل الملفات تحت فولدر خاص بالطلب ده، وبيرجع مسارات الملفات
async function uploadTeacherFiles(applicationId, files) {
  const paths = [];
  for (const file of files) {
    const path = `${applicationId}/${Date.now()}-${file.name}`;
    const { error } = await supabase.storage.from(TEACHER_BUCKET).upload(path, file);
    if (!error) paths.push(path);
  }
  return paths;
}

// تقديم طلب جديد — fields: {full_name, email, phone, subjects, experience}, files: FileList/Array
async function submitTeacherApplication(fields, files) {
  const applicationId = crypto.randomUUID();
  const portfolio_paths = files?.length ? await uploadTeacherFiles(applicationId, files) : [];
  const { error } = await supabase.from('teacher_applications').insert({
    id: applicationId, ...fields, portfolio_paths,
  });
  if (error) throw error;
  return true;
}

// (للأدمن) كل الطلبات بحالة معيّنة، الأحدث الأول
async function listTeacherApplications(status = 'pending') {
  try {
    const { data, error } = await supabase.from('teacher_applications')
      .select('*').eq('status', status).order('created_at', { ascending: false });
    if (error) return [];
    return data || [];
  } catch { return []; }
}

// (للأدمن) قبول/رفض طلب
async function setTeacherApplicationStatus(id, status) {
  try {
    const { error } = await supabase.from('teacher_applications').update({ status }).eq('id', id);
    return !error;
  } catch { return false; }
}

// (للأدمن) رابط مؤقت لمعاينة ملف مرفوع (ساعة واحدة)
async function getTeacherFileUrl(path) {
  try {
    const { data, error } = await supabase.storage.from(TEACHER_BUCKET).createSignedUrl(path, 3600);
    if (error) return null;
    return data?.signedUrl || null;
  } catch { return null; }
}

export {
  signup, login, loginGoogle, logout, setPassword, sendPasswordReset,
  getAccessToken, saveProgress, getProgress,
  getProfile, updateProfile,
  getMyClasses, getStudentsOfClass, getProgressFor, getStudentDetail,
  createAssignment, getClassAssignments, getAssignmentSubmissions, deleteAssignment,
  getMyAssignments, submitAssignment,
  addEvaluation, getStudentEvaluations, deleteEvaluation, getMyEvaluations,
  createAnnouncement, getClassAnnouncements, deleteAnnouncement, getMyAnnouncements,
  createCustomLesson, getMyCustomLessons, deleteCustomLesson, getMyAvailableLessons, getCustomLesson,
  submitTeacherApplication, listTeacherApplications, setTeacherApplicationStatus, getTeacherFileUrl,
  adminSetTeacher, adminSetRole, adminAddClass, adminListClasses,
  onAuthChange, isAdmin, supabase,
};
