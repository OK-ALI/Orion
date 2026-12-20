package expo.modules.orionappicon

import android.content.Context
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import org.json.JSONObject

internal class FileLauncherJournal(context: Context) : LauncherJournal {
  private val file = AtomicFile(File(context.noBackupFilesDir, "orion-app-icon-v1.json"))

  override fun read(): LauncherRecord {
    val raw = try {
      file.readFully().toString(Charsets.UTF_8)
    } catch (error: FileNotFoundException) {
      if (file.baseFile.exists()) throw error
      return LauncherRecord()
    }
    val value = JSONObject(raw)
    check(value.getInt("version") == 1 && value.has("confirmed") && value.has("pending"))
    return LauncherRecord(value.icon("confirmed"), value.optJSONObject("pending")?.let { pending ->
      LauncherPending(
        pending.getString("id").also { check(it.isNotBlank()) },
        pending.icon("prior"),
        checkNotNull(pending.icon("desired")),
        pending.getBoolean("repairAttempted"),
      )
    }.also { check(it != null || value.isNull("pending")) })
  }

  override fun write(record: LauncherRecord) {
    val data = JSONObject()
      .put("version", 1)
      .put("confirmed", record.confirmed?.id ?: JSONObject.NULL)
      .put("pending", record.pending?.let {
        JSONObject().put("id", it.id)
          .put("prior", it.prior?.id ?: JSONObject.NULL)
          .put("desired", it.desired.id)
          .put("repairAttempted", it.repairAttempted)
      } ?: JSONObject.NULL)
      .toString().toByteArray(Charsets.UTF_8)
    val stream = file.startWrite()
    try {
      stream.write(data)
      stream.fd.sync()
    } catch (error: Exception) {
      file.failWrite(stream)
      throw error
    }
    file.finishWrite(stream)
    // AtomicFile can report some finish failures via logs. Verify the committed record.
    check(read() == record)
  }

  private fun JSONObject.icon(key: String): LauncherIcon? {
    check(has(key))
    return if (isNull(key)) null else checkNotNull(LauncherIcon.forId(getString(key)))
  }
}
