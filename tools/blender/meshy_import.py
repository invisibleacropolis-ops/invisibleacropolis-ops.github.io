"""Normalise Meshy downloads into Kakuriyo world models.

Run inside Blender (5.x):
    exec(open(r"<repo>/tools/blender/meshy_import.py").read()); result = main()          # every asset
    exec(open(r"<repo>/tools/blender/meshy_import.py").read()); result = main(["lantern"])

Reads tools/meshy/assets.json. For each asset whose download is in
tools/meshy/.cache/<name>.glb it:
  1. imports the GLB into a scratch collection and joins it into one mesh;
  2. scales it uniformly by `fit` (height, footprint width or largest side),
     base centred on the origin (or centred, origin "center"), turned by
     `yaw` so its front faces +z (three.js space);
  3. shrinks the base-colour texture to `texture` pixels and names it;
  4. exports public/kami/models/meshy/<name>.glb: Draco geometry, a JPEG
     texture, UVs and normals (the runtime supplies its own toon material).
The open file is left as it was.
"""
import bpy, json, os
from mathutils import Matrix, Vector

REPO = r"C:\GITLOCAL\invisibleacropolis-ops.github.io"
CATALOG = os.path.join(REPO, "tools", "meshy", "assets.json")
CACHE = os.path.join(REPO, "tools", "meshy", ".cache")
OUT_DIR = os.path.join(REPO, "public", "kami", "models", "meshy")


def scratch():
    coll = bpy.data.collections.get("_MeshyImport") or bpy.data.collections.new("_MeshyImport")
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)
    for ob in list(coll.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    coll.hide_viewport = coll.hide_render = False
    return coll


def import_glb(path, coll):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [ob for ob in bpy.data.objects if ob not in before]
    for ob in new:
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        coll.objects.link(ob)
    meshes = [ob for ob in new if ob.type == "MESH"]
    # Bake every object's world transform into its mesh, then drop the empties.
    for ob in meshes:
        ob.data.transform(ob.matrix_world)
        ob.parent = None
        ob.matrix_world = Matrix.Identity(4)
    for ob in new:
        if ob.type != "MESH":
            bpy.data.objects.remove(ob, do_unlink=True)
    if len(meshes) > 1:
        with bpy.context.temp_override(active_object=meshes[0], selected_editable_objects=meshes):
            bpy.ops.object.join()
    return meshes[0]


def normalise(ob, fit, origin, yaw):
    """Scale uniformly by `fit` ([mode, value]) and move the origin to the base
    centre (or the bounding-box centre), then turn by yaw about the up axis."""
    me = ob.data
    xs = [v.co.x for v in me.vertices]; ys = [v.co.y for v in me.vertices]; zs = [v.co.z for v in me.vertices]
    ext = (max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))
    mode, value = fit
    span = {"height": ext[2], "width": max(ext[0], ext[1]), "size": max(ext)}[mode]
    scale = value / max(1e-6, span)
    z0 = (min(zs) + max(zs)) / 2 if origin == "center" else min(zs)
    centre = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, z0))
    # three.js yaw about +y is the same turn as Blender's about +z.
    me.transform(Matrix.Rotation(yaw, 4, "Z") @ Matrix.Scale(scale, 4) @ Matrix.Translation(-centre))
    me.update()
    return [round(e * scale, 1) for e in ext]


def shrink_texture(ob, name, size):
    images = []
    for slot in ob.material_slots:
        if slot.material and slot.material.use_nodes:
            for node in slot.material.node_tree.nodes:
                if node.type == "TEX_IMAGE" and node.image:
                    images.append(node.image)
    for i, img in enumerate(images):
        if max(img.size) > size:
            img.scale(size, size)
        img.name = f"{name}_{i}"
    return [list(img.size) for img in images]


def export(ob, path):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    ob.select_set(True)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_apply=True,
        export_texcoords=True, export_normals=True, export_vertex_color="NONE", export_attributes=False,
        export_materials="EXPORT", export_image_format="JPEG", export_image_quality=86,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
        export_draco_position_quantization=14, export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )
    return os.path.getsize(path)


def main(names=None):
    catalog = json.load(open(CATALOG, encoding="utf-8"))
    coll = scratch()
    log = {}
    for asset in catalog["assets"]:
        name = asset["name"]
        if names and name not in names:
            continue
        src = os.path.join(CACHE, f"{name}.glb")
        if not os.path.exists(src):
            log[name] = "not downloaded"
            continue
        ob = import_glb(src, coll)
        ob.name = ob.data.name = name
        size = normalise(ob, asset["fit"], asset.get("origin", "base"), asset.get("yaw", 0.0))
        textures = shrink_texture(ob, name, asset.get("texture", 1024))
        out = os.path.join(OUT_DIR, f"{name}.glb")
        tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        log[name] = {"triangles": tris, "size_xyz_blender": size, "textures": textures, "bytes": export(ob, out)}
        mats = [s.material for s in ob.material_slots if s.material]
        mesh = ob.data
        bpy.data.objects.remove(ob, do_unlink=True)
        bpy.data.meshes.remove(mesh)
        for m in mats:
            if m.users == 0:
                bpy.data.materials.remove(m)
    bpy.data.collections.remove(coll)
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    return log
