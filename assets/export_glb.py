"""Optimize the campus model for a three.js web game and export GLB.

Run:  blender --background assets/campus_real.blend --python export_glb.py
Output: public/assets/campus.glb  (mesh-only, per-material joins, decimated foliage)
"""
import bpy, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "public", "assets", "campus.glb")
os.makedirs(os.path.dirname(OUT), exist_ok=True)

# ------------------------------------------------ stats helper
def stats():
    tris = 0
    for o in bpy.data.objects:
        if o.type == 'MESH':
            me = o.data
            tris += sum(len(p.vertices) - 2 for p in me.polygons)
    return len([o for o in bpy.data.objects if o.type == 'MESH']), tris

m0, t0 = stats()
print(f"BEFORE: {m0} meshes, {t0} triangles")

# ------------------------------------------------ drop non-mesh objects
for o in list(bpy.data.objects):
    if o.type not in ('MESH', 'TEXT'):
        bpy.data.objects.remove(o)

# ------------------------------------------------ text -> mesh
dg = bpy.context.evaluated_depsgraph_get()
for o in list(bpy.data.objects):
    if o.type == 'TEXT':
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        new = bpy.data.objects.new(o.name, me)
        new.matrix_world = o.matrix_world.copy()
        for ms in o.material_slots:
            me.materials.append(ms.material)
        bpy.context.scene.collection.objects.link(new)
        bpy.data.objects.remove(o)
print("text converted")

# ------------------------------------------------ decimate foliage (biggest poly cost)
dec_mods = []
for o in bpy.data.objects:
    if o.type != 'MESH' or not o.active_material:
        continue
    if o.active_material.name.startswith('Leaf') or o.active_material.name in ('Trunk',):
        m = o.modifiers.new('Dec', 'DECIMATE')
        m.ratio = 0.35
        dec_mods.append(o)
print("decimated", len(dec_mods), "foliage objects")

# ------------------------------------------------ join meshes per material
groups = {}
for o in bpy.data.objects:
    if o.type != 'MESH' or not o.active_material:
        continue
    groups.setdefault(o.active_material.name, []).append(o)

bpy.ops.object.select_all(action='DESELECT') if False else None
joined = 0
for mname, objs in groups.items():
    objs.sort(key=lambda o: o.name)
    for o in objs:
        o.select_set(True)
    try:
        with bpy.context.temp_override(
            active_object=objs[0],
            selected_editable_objects=objs,
            selected_objects=objs,
        ):
            bpy.ops.object.join()
        joined += 1
    except Exception as e:
        print("join failed for", mname, e)
    for o in objs[1:]:
        pass
print("joined into", len(bpy.data.objects), "objects")

m1, t1 = stats()
print(f"AFTER JOIN: {m1} meshes, {t1} triangles")

# ------------------------------------------------ export GLB
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    export_apply=True,          # bake solidify/decimate modifiers
    export_materials='EXPORT',
    export_cameras=False,
    export_lights=False,
    export_yup=True,
)
size = os.path.getsize(OUT)
print(f"EXPORTED {OUT} ({size/1e6:.1f} MB)")
